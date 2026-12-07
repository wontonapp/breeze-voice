import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'

import type { FastifyReply, FastifyRequest } from 'fastify'

import { FORMAT_MIME, SPEECH_TEXT_MAX, SPEED_MAX, SPEED_MIN, type SpeechFormat } from '@breeze/shared'

const CONVERT_MAX_SECONDS = 600
import type { GatewayContext } from '../context.js'
import { engineFetch } from '../engine-client.js'
import { InputError } from '../speech-input.js'
import { fixWavHeader, inspectAudio, MediaError, transcode, wavHeader } from '../media.js'
import { sendError, sendUpstream, UpstreamError } from '../api-errors.js'

export async function convertHandler(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { config, queue, store, log } = ctx
  if (!req.isMultipart()) {
    await sendError(reply, 400, '用 multipart/form-data 上传录音')
    return
  }

  const fields = new Map<string, string>()
  let source: { buffer: Buffer; filename: string } | null = null
  let refAudio: { buffer: Buffer; filename: string } | null = null
  let release = (): void => {}
  let onAbort = (): void => {}
  let controller: AbortController | null = null
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer()
        if (part.file.truncated || buffer.length > config.uploadMaxBytes) throw new InputError('录音太大了')
        const filename = typeof part.filename === 'string' && part.filename ? part.filename : 'recording'
        if (part.fieldname === 'source') source = { buffer, filename }
        if (part.fieldname === 'ref_audio') refAudio = { buffer, filename }
        continue
      }
      fields.set(part.fieldname, typeof part.value === 'string' ? part.value : '')
    }
    if (!source || source.buffer.length === 0) throw new InputError('要上传要被换声音的录音')
    const voice = (fields.get('voice') ?? fields.get('voice_id') ?? '').trim() || null
    const refText = (fields.get('ref_text') ?? '').trim() || null
    if (!voice && !refText) throw new InputError('选一个目标声音，或给出目标声音的参考文稿')
    if (!voice && !refAudio) throw new InputError('选一个目标声音，或上传目标声音的参考录音')
    if (refText && refText.length > SPEECH_TEXT_MAX) {
      throw new InputError(`参考文稿最多 ${SPEECH_TEXT_MAX} 个字符`)
    }

    const format = parseFormat(fields.get('format') ?? fields.get('response_format'))
    const speed = parseSpeed(fields.get('speed'))
    const keep = Math.min(Math.max(Number(fields.get('keep_acoustic') ?? 0) || 0, 0), 2)
    const sourceAudio = await inspectAudio(source.buffer, source.filename, CONVERT_MAX_SECONDS)

    controller = new AbortController()
    const untrack = queue.track(controller)
    release = (): void => {
      controller?.signal.removeEventListener('abort', onAbort)
      untrack()
      req.releaseHold?.()
    }
    reply.raw.once('close', () => {
      controller?.abort()
      release()
    })

    const prepared = await queue.run(
      async (signal) => {
        req.releaseHold ??= queue.hold()
        const form = new FormData()
        form.set('source', new Blob([new Uint8Array(sourceAudio.wav)], { type: 'audio/wav' }), 'source.wav')
        if (voice) form.set('voice_id', voice)
        if (refText) form.set('ref_text', refText)
        if (refAudio) {
          const target = await inspectAudio(refAudio.buffer, refAudio.filename, 300)
          form.set('ref_audio', new Blob([new Uint8Array(target.wav)], { type: 'audio/wav' }), 'reference.wav')
        }
        form.set('keep_acoustic', String(keep))
        if (fields.has('seed')) form.set('seed', fields.get('seed') ?? '42')
        if (fields.has('cfg_scale')) form.set('cfg_scale', fields.get('cfg_scale') ?? '1')
        if (fields.has('text')) form.set('text', fields.get('text') ?? '')

        const res = await engineFetch(ctx.engine, { path: '/v1/audio/convert', init: { method: 'POST', body: form }, signal })
        if (!res.ok) throw new UpstreamError(res.status, await res.text())
        const outputId = res.headers.get('x-output-file')?.replace(/\.wav$/i, '') ?? null
        const sampleRate = Number(res.headers.get('x-sample-rate')) || 24_000
        if (format === 'pcm' && speed === 1) {
          if (!res.body) throw new UpstreamError(502, '引擎没有返回音频')
          return { body: Readable.fromWeb(res.body as unknown as ReadableStream<Uint8Array>) as unknown as Readable, format, sampleRate, outputId, contentType: FORMAT_MIME.pcm }
        }
        const pcm = Buffer.from(await res.arrayBuffer())
        if (format === 'wav' && speed === 1) {
          const bytes = fixWavHeader(Buffer.concat([wavHeader(sampleRate), pcm]))
          return { body: bytes, format, sampleRate, outputId, contentType: FORMAT_MIME.wav }
        }
        const bytes = await transcode(pcm, 'pcm', format, speed)
        return { body: bytes, format, sampleRate, outputId, contentType: FORMAT_MIME[format] }
      },
      { signal: controller.signal, waitMs: config.queueWaitMs },
    )

    if (prepared.body instanceof Readable) {
      const body = prepared.body
      onAbort = () => {
        try {
          body.destroy()
        } catch {
          /* already closed */
        }
      }
      if (controller.signal.aborted) onAbort()
      else controller.signal.addEventListener('abort', onAbort, { once: true })
      body.once('end', release)
      body.once('close', release)
    }

    reply.header('Content-Type', prepared.contentType)
    reply.header('X-Sample-Rate', String(prepared.sampleRate))
    reply.header('Cache-Control', 'no-store')
    if (prepared.outputId) {
      reply.header('X-Output-Id', prepared.outputId)
      await store
        .writeMeta(prepared.outputId, { owner: req.owner, voice, format: prepared.format })
        .catch((error: Error) => log(`写输出元数据失败：${error.message}`))
    }
    if (prepared.body instanceof Buffer) reply.header('Content-Length', String(prepared.body.length))
    if (controller?.signal.aborted) {
      release()
      reply.type('application/json; charset=utf-8')
      await sendError(reply, 503, '正在让出显卡，稍后重试')
      return
    }
    await reply.send(prepared.body)
    if (!(prepared.body instanceof Readable)) release()
  } catch (error) {
    release()
    if (reply.raw.destroyed || reply.sent) return
    if (controller?.signal.aborted) {
      await sendError(reply, 503, '正在让出显卡，稍后重试')
      return
    }
    if (error instanceof InputError) await sendError(reply, 400, error.message)
    else if (error instanceof MediaError) await sendError(reply, 400, `录音读不出来：${error.message}`)
    else if (error instanceof UpstreamError) await sendUpstream(reply, error)
    else await sendError(reply, 502, (error as Error).message || '转换失败', 'server_error')
  }
}

function parseFormat(value: string | undefined): SpeechFormat {
  if (!value) return 'wav'
  if (value === 'ogg') return 'opus'
  if (['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'].includes(value)) return value as SpeechFormat
  throw new InputError('format 不对')
}

function parseSpeed(value: string | undefined): number {
  if (!value) return 1
  const speed = Number(value)
  if (!Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
    throw new InputError(`speed 必须在 ${SPEED_MIN} 到 ${SPEED_MAX} 之间`)
  }
  return speed
}
