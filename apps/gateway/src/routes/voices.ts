import { rm } from 'node:fs/promises'
import path from 'node:path'

import type { FastifyReply, FastifyRequest } from 'fastify'

import {
  UPLOAD_MAX_BYTES,
  VOICE_MAX_SECONDS,
  SPEECH_TEXT_MAX,
  VOICE_MIN_SECONDS,
  VOICE_NAME_MAX,
  VOICE_NAME_PATTERN,
  type Voice,
} from '@breeze/shared'
import type { GatewayContext } from '../context.js'
import { engineBody, engineFetch, engineJson } from '../engine-client.js'
import { InputError } from '../speech-input.js'
import { inspectAudio, MediaError } from '../media.js'
import { sendError, sendUpstream, UpstreamError } from '../api-errors.js'

interface EngineVoice {
  id: string
  frames: number
  seconds: number
  saved: boolean
  ref_text?: string
  description?: string
}

function toVoice(voice: EngineVoice): Voice {
  return {
    id: voice.id,
    name: voice.id,
    description: voice.description ?? '',
    refText: voice.ref_text ?? '',
    seconds: Math.round((voice.seconds || 0) * 10) / 10,
    saved: Boolean(voice.saved),
    preset: voice.id.startsWith('preset-'),
  }
}

export async function listVoices(ctx: GatewayContext, _req: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await ctx.engine.start()
    const voices = await engineJson<EngineVoice[]>(ctx.engine, { path: '/v1/voices', timeoutMs: 10_000 })
    await reply.send({ voices: voices.map(toVoice) })
  } catch (error) {
    await handleEngineError(reply, error)
  }
}

export async function createVoice(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { config, queue } = ctx
  if (!req.isMultipart()) {
    await sendError(reply, 400, '用 multipart/form-data 上传录音')
    return
  }

  const fields = new Map<string, string>()
  let audio: { buffer: Buffer; filename: string } | null = null
  let untrack = (): void => {}
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'audio' && part.fieldname !== 'ref_audio') {
          await part.toBuffer()
          continue
        }
        const buffer = await part.toBuffer()
        if (part.file.truncated || buffer.length > Math.min(config.uploadMaxBytes, UPLOAD_MAX_BYTES)) {
          throw new InputError('录音太大了')
        }
        const filename = typeof part.filename === 'string' && part.filename ? part.filename : 'voice'
        audio = { buffer, filename }
        continue
      }
      fields.set(part.fieldname, typeof part.value === 'string' ? part.value : '')
    }
    if (!audio || audio.buffer.length === 0) throw new InputError('要上传一段录音')

    const name = (fields.get('name') ?? '').trim()
    if (!name) throw new InputError('给这个声音起个名字')
    if (!VOICE_NAME_PATTERN.test(name)) throw new InputError('名字只能用字母、数字、- 和 _')
    if (name.length > VOICE_NAME_MAX) throw new InputError(`名字最多 ${VOICE_NAME_MAX} 个字符`)
    const refText = (fields.get('ref_text') ?? '').trim()
    if (!refText) throw new InputError('要填录音的原文')
    if (refText.length > SPEECH_TEXT_MAX) throw new InputError(`原文最多 ${SPEECH_TEXT_MAX} 个字符`)
    const description = (fields.get('description') ?? '').trim().slice(0, 300)

    const { wav, seconds } = await inspectAudio(audio.buffer, audio.filename, VOICE_MAX_SECONDS)
    if (seconds < VOICE_MIN_SECONDS) throw new InputError(`录音太短，至少 ${VOICE_MIN_SECONDS} 秒`)

    const controller = new AbortController()
    untrack = queue.track(controller)
    reply.raw.once('close', () => {
      controller.abort()
      untrack()
    })
    const voice = await queue.run(
      async (signal) => {
        const form = new FormData()
        form.set('ref_audio', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), `${name}.wav`)
        form.set('ref_text', refText)
        form.set('name', name)
        if (description) form.set('description', description)
        const res = await engineFetch(ctx.engine, { path: '/v1/voices', init: { method: 'POST', body: form }, signal })
        if (!res.ok) throw new UpstreamError(res.status, await res.text())
        return (await res.json()) as EngineVoice
      },
      { signal: controller.signal, waitMs: config.queueWaitMs },
    )
    await reply.code(201).send(toVoice(voice))
    untrack()
  } catch (error) {
    untrack()
    if (error instanceof InputError) await sendError(reply, 400, error.message)
    else if (error instanceof MediaError) await sendError(reply, 400, `录音读不出来：${error.message}`)
    else await handleEngineError(reply, error)
  }
}

export async function deleteVoice(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  if (!id || !VOICE_NAME_PATTERN.test(id) || id.length > VOICE_NAME_MAX) {
    await sendError(reply, 400, '声音编号不对')
    return
  }
  if (id.startsWith('preset-')) {
    await sendError(reply, 400, '自带声音不能删')
    return
  }
  try {
    await ctx.engine.start()
    await engineBody(ctx.engine, { path: `/v1/voices/${encodeURIComponent(id)}`, init: { method: 'DELETE' }, timeoutMs: 15_000 })
    await rm(path.join(ctx.config.voicesDir, `${id}.breeze`), { force: true })
    await reply.send({ id })
  } catch (error) {
    await handleEngineError(reply, error)
  }
}

export async function patchVoice(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  const body = (req.body ?? {}) as { description?: unknown }
  if (!id || !VOICE_NAME_PATTERN.test(id) || id.length > VOICE_NAME_MAX) {
    await sendError(reply, 400, '声音编号不对')
    return
  }
  if (body.description !== undefined && typeof body.description !== 'string') {
    await sendError(reply, 400, 'description 必须是字符串')
    return
  }
  try {
    await ctx.engine.start()
    const voice = await engineJson<EngineVoice>(ctx.engine, {
      path: `/v1/voices/${encodeURIComponent(id)}`,
      init: {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description: body.description ?? '' }),
      },
      timeoutMs: 15_000,
    })
    await reply.send(toVoice(voice))
  } catch (error) {
    await handleEngineError(reply, error)
  }
}

export async function handleEngineError(reply: FastifyReply, error: unknown): Promise<void> {
  if (error instanceof UpstreamError) {
    await sendUpstream(reply, error)
    return
  }
  await sendError(reply, 502, (error as Error).message || '语音引擎出错', 'server_error')
}
