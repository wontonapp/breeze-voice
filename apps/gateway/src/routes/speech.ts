import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'

import type { FastifyReply, FastifyRequest } from 'fastify'

import { FORMAT_MIME, type SpeechFormat } from '@breeze/shared'
import type { GatewayContext } from '../context.js'
import { InputError, parseFormSpeech, parseJsonSpeech, toEngineJson, type SpeechInput } from '../speech-input.js'
import { engineFetch } from '../engine-client.js'
import { QueueFullError, QueueTimeoutError } from '../queue.js'
import { inspectAudio, MediaError, transcode, wavHeader } from '../media.js'
import { sendError, sendUpstream, UpstreamError } from '../api-errors.js'

interface Prepared {
  body: Buffer | Readable
  contentType: string
  bytes: number | null
  outputId: string | null
  sampleRate: number | null
}

const BUFFERED: Record<SpeechFormat, boolean> = { mp3: false, wav: false, opus: true, aac: true, flac: true, pcm: false }

export async function speechHandler(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { config, queue, store, log } = ctx
  let input: SpeechInput
  try {
    input = req.isMultipart() ? await parseFormSpeech(req, config.uploadMaxBytes) : parseJsonSpeech(req.body)
    if (input.refAudio && !input.refText) throw new InputError('上传参考录音时要写 ref_text（录音的原文）')
  } catch (error) {
    const message = error instanceof InputError ? error.message : `请求格式不对：${(error as Error).message}`
    await sendError(reply, 400, message)
    return
  }

  const controller = new AbortController()
  const untrack = queue.track(controller)
  let onAbort = (): void => {}
  const release = (): void => {
    controller.signal.removeEventListener('abort', onAbort)
    untrack()
    req.releaseHold?.()
  }
  reply.raw.once('close', () => {
    controller.abort()
    release()
  })

  try {
    const prepared = await queue.run((signal) => {
      req.releaseHold ??= queue.hold()
      return dispatch(ctx, input, signal)
    }, {
      signal: controller.signal,
      waitMs: config.queueWaitMs,
    })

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

    if (prepared.sampleRate) reply.header('X-Sample-Rate', String(prepared.sampleRate))
    if (prepared.outputId) reply.header('X-Output-Id', prepared.outputId)
    reply.header('Cache-Control', 'no-store')
    reply.header('Content-Type', prepared.contentType)
    if (prepared.bytes !== null) reply.header('Content-Length', String(prepared.bytes))
    const query = req.query as Record<string, string | undefined>
    if (query.download === '1' && prepared.outputId) {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      reply.header('Content-Disposition', `attachment; filename="breeze-${stamp}.${input.format}"`)
    }

    if (prepared.outputId && !input.preview) {
      await store
        .writeMeta(prepared.outputId, {
          owner: req.owner,
          voice: input.voice,
          instructions: input.instructions ?? undefined,
          format: input.format,
        })
        .catch((error: Error) => log(`写输出元数据失败：${error.message}`))
      void store.pruneWavs(config.outputKeep).catch(() => {})
    }

    if (controller.signal.aborted) {
      if (prepared.body instanceof Readable) await prepared.body.toArray().catch(() => [])
      release()
      reply.type('application/json; charset=utf-8')
      await sendError(reply, 503, '正在让出显卡，稍后重试')
      return
    }

    await reply.send(prepared.body)
    if (!(prepared.body instanceof Readable)) release()
    if (input.preview && prepared.outputId) {
      await store.delete(prepared.outputId).catch((error: Error) => log(`删除试听失败：${error.message}`))
    }
  } catch (error) {
    release()
    if (reply.raw.destroyed || reply.sent) return
    if (controller.signal.aborted) {
      await sendError(reply, 503, '正在让出显卡，稍后重试')
      return
    }
    await sendSpeechError(reply, error)
  }
}

async function dispatch(ctx: GatewayContext, input: SpeechInput, signal: AbortSignal): Promise<Prepared> {
  const { engine } = ctx

  if (input.refAudio) {
    let reference
    try {
      reference = await inspectAudio(input.refAudio.buffer, input.refAudio.filename, 120)
    } catch (error) {
      if (error instanceof MediaError) throw new InputError(`参考录音读不出来：${error.message}`)
      throw error
    }
    if (reference.seconds < 2) throw new InputError('参考录音太短，至少 2 秒')
    const form = new FormData()
    form.set('text', input.input)
    form.set('ref_audio', new Blob([new Uint8Array(reference.wav)], { type: 'audio/wav' }), 'reference.wav')
    if (input.refText) form.set('ref_text', input.refText)
    if (input.voice) form.set('voice_id', input.voice)
    if (input.instructions) form.set('instruction', input.instructions)
    if (input.cfgScale !== null) form.set('cfg_scale', String(input.cfgScale))
    if (input.seed !== null) form.set('seed', String(input.seed))

    const res = await engineFetch(engine, { path: '/v1/audio/speech', init: { method: 'POST', body: form }, signal })
    return finishResponse(res, input, signal, false)
  }

  if (input.sse) {
    const res = await engineFetch(engine, {
      path: '/v1/audio/speech',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(toEngineJson(input, input.format, true)),
      },
      signal,
    })
    return finishSse(res, input)
  }

  const passthrough = input.speed === 1 && !BUFFERED[input.format]
  const res = await engineFetch(engine, {
    path: '/v1/audio/speech',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(toEngineJson(input, passthrough ? input.format : 'pcm', false)),
    },
    signal,
  })
  return finishResponse(res, input, signal, passthrough)
}

async function finishResponse(res: Response, input: SpeechInput, _signal: AbortSignal, passthrough: boolean): Promise<Prepared> {
  if (!res.ok) throw new UpstreamError(res.status, await res.text())
  const outputId = res.headers.get('x-output-file')?.replace(/\.wav$/i, '') ?? null
  const sampleRate = Number(res.headers.get('x-sample-rate')) || 24_000
  const type = res.headers.get('content-type') || ''

  if (!passthrough) {
    // transcode-required requests always ask the engine for pcm, except the form path which is pcm anyway
    const source = Buffer.from(await res.arrayBuffer())
    const audio = await transcode(source, 'pcm', input.format, input.speed)
    return { body: audio, contentType: FORMAT_MIME[input.format], bytes: audio.length, outputId, sampleRate }
  }

  if (!res.body) throw new UpstreamError(502, '引擎没有返回音频')
  if (type.startsWith('audio/pcm') && input.format === 'wav') {
    const body = Readable.from((async function* () {
      yield wavHeader(sampleRate)
      for await (const chunk of nodeStream(res)) yield chunk
    })())
    return { body, contentType: FORMAT_MIME.wav, bytes: null, outputId, sampleRate }
  }
  return {
    body: nodeStream(res),
    contentType: type.startsWith('audio/') ? type : FORMAT_MIME[input.format],
    bytes: null,
    outputId,
    sampleRate,
  }
}

async function finishSse(res: Response, input: SpeechInput): Promise<Prepared> {
  if (!res.ok) throw new UpstreamError(res.status, await res.text())
  const outputId = res.headers.get('x-output-file')?.replace(/\.wav$/i, '') ?? null
  const sampleRate = Number(res.headers.get('x-sample-rate')) || 24_000

  if (input.speed === 1 && !BUFFERED[input.format]) {
    return { body: nodeStream(res), contentType: 'text/event-stream', bytes: null, outputId, sampleRate }
  }

  // buffered formats (and any speed change) need the whole clip; re-emit it as one sse frame
  const source = decodeSse(await res.text())
  const from: SpeechFormat = BUFFERED[input.format] ? 'wav' : input.format
  const audio = await transcode(source, from, input.format, input.speed)
  return { body: Buffer.from(openAiSse(audio)), contentType: 'text/event-stream', bytes: null, outputId, sampleRate }
}

function nodeStream(res: Response): Readable {
  return Readable.fromWeb(res.body as unknown as ReadableStream<Uint8Array>) as unknown as Readable
}

/** Concatenates the base64 audio in an OpenAI speech sse stream. */
function decodeSse(text: string): Buffer {
  const chunks: Buffer[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try {
      const event = JSON.parse(payload) as { audio?: string }
      if (event.audio) chunks.push(Buffer.from(event.audio, 'base64'))
    } catch {
      /* 非 audio 事件（done/usage）跳过 */
    }
  }
  return Buffer.concat(chunks)
}

function openAiSse(audio: Buffer): string {
  return (
    `data: ${JSON.stringify({ type: 'speech.audio.delta', audio: audio.toString('base64') })}\n\n` +
    'data: {"type":"speech.audio.done","usage":{"input_tokens":0,"output_tokens":0,"total_tokens":0}}\n\n'
  )
}

async function sendSpeechError(reply: FastifyReply, error: unknown): Promise<void> {
  if (error instanceof QueueFullError) {
    await sendError(reply, 429, error.message, 'rate_limit_error', 'queue_full')
  } else if (error instanceof QueueTimeoutError) {
    await sendError(reply, 503, error.message, 'server_error', 'queue_timeout')
  } else if (error instanceof InputError) {
    await sendError(reply, 400, error.message)
  } else if (error instanceof UpstreamError) {
    await sendUpstream(reply, error)
  } else if (error instanceof MediaError) {
    await sendError(reply, 500, `转码失败：${error.message}`, 'server_error')
  } else {
    await sendError(reply, 502, (error as Error).message || '语音引擎出错', 'server_error')
  }
}
