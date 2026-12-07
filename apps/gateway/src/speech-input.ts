import type { FastifyRequest } from 'fastify'

import {
  SPEECH_FORMATS,
  SPEECH_TEXT_MAX,
  SPEED_MAX,
  SPEED_MIN,
  type SpeechFormat,
} from '@breeze/shared'

export class InputError extends Error {}

export interface SpeechInput {
  input: string
  voice: string | null
  instructions: string | null
  format: SpeechFormat
  speed: number
  cfgScale: number | null
  seed: number | null
  sse: boolean
  preview: boolean
  refAudio: { buffer: Buffer; filename: string } | null
  refText: string | null
}

const FORMAT_ALIASES: Record<string, SpeechFormat> = {
  mp3: 'mp3',
  mpeg: 'mp3',
  wav: 'wav',
  opus: 'opus',
  ogg: 'opus',
  aac: 'aac',
  flac: 'flac',
  pcm: 'pcm',
}

function textField(value: unknown, name: string, max: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new InputError(`${name} 必须是字符串`)
  return value.length > max ? value.slice(0, max) : value
}

function numberField(value: unknown, name: string, min: number, max: number): number | null {
  if (value === undefined || value === null || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new InputError(`${name} 必须在 ${min} 到 ${max} 之间`)
  }
  return number
}

function voiceField(value: unknown): string | null {
  if (value === undefined || value === null) return null
  let raw: unknown = value
  if (typeof value === 'object' && 'id' in value) raw = value.id
  if (typeof raw !== 'string') throw new InputError('voice 可以是字符串或 {"id":"…"}')
  const voice = raw.trim()
  return !voice || voice === 'design' || voice === 'default' ? null : voice
}

function formatField(value: unknown): SpeechFormat {
  if (value === undefined || value === null || value === '') return 'mp3'
  const format = FORMAT_ALIASES[String(value).toLowerCase()]
  if (!format) throw new InputError(`response_format 只能是 ${SPEECH_FORMATS.join('、')}`)
  return format
}

function finish(input: SpeechInput): SpeechInput {
  if (!input.input.trim()) throw new InputError('input 是必填的')
  return input
}

export function parseJsonSpeech(body: unknown): SpeechInput {
  if (typeof body !== 'object' || body === null) throw new InputError('请求体必须是 JSON 对象')
  const value = body as Record<string, unknown>
  return finish({
    input: textField(value.input ?? value.text, 'input', SPEECH_TEXT_MAX) ?? '',
    voice: voiceField(value.voice ?? value.voice_id),
    instructions: textField(value.instructions ?? value.instruction, 'instructions', 2000),
    format: formatField(value.response_format ?? value.format),
    speed: numberField(value.speed, 'speed', SPEED_MIN, SPEED_MAX) ?? 1,
    cfgScale: numberField(value.cfg_scale, 'cfg_scale', 1, 6),
    seed: numberField(value.seed, 'seed', 0, 2 ** 31 - 1),
    sse: value.stream_format === 'sse',
    preview: value.preview === true,
    refAudio: null,
    refText: textField(value.ref_text, 'ref_text', SPEECH_TEXT_MAX),
  })
}

export async function parseFormSpeech(req: FastifyRequest, maxBytes: number): Promise<SpeechInput> {
  if (!req.isMultipart()) throw new InputError('用 multipart/form-data 或 JSON 提交')
  const fields = new Map<string, string>()
  let refAudio: SpeechInput['refAudio'] = null

  for await (const part of req.parts()) {
    if (part.type === 'file') {
      if (part.fieldname !== 'ref_audio' && part.fieldname !== 'audio') {
        await part.toBuffer()
        continue
      }
      if (part.fieldname === 'ref_audio' || part.fieldname === 'audio') {
        const buffer = await part.toBuffer()
        if (part.file.truncated || buffer.length > maxBytes) throw new InputError('参考录音太大了')
        const filename = typeof part.filename === 'string' && part.filename ? part.filename : 'reference'
        if (buffer.length > 0) refAudio = { buffer, filename }
      }
      continue
    }
    const value = typeof part.value === 'string' ? part.value : ''
    if (Buffer.byteLength(value) > 64 * 1024) throw new InputError(`${part.fieldname} 太长`)
    fields.set(part.fieldname, value)
  }

  return finish({
    input: fields.get('input') ?? fields.get('text') ?? '',
    voice: voiceField(fields.get('voice') ?? fields.get('voice_id')),
    instructions: fields.get('instructions') ?? fields.get('instruction') ?? null,
    format: formatField(fields.get('response_format') ?? fields.get('format')),
    speed: numberField(fields.get('speed') ?? null, 'speed', SPEED_MIN, SPEED_MAX) ?? 1,
    cfgScale: numberField(fields.get('cfg_scale') ?? null, 'cfg_scale', 1, 6),
    seed: numberField(fields.get('seed') ?? null, 'seed', 0, 2 ** 31 - 1),
    sse: false,
    preview: false,
    refAudio,
    refText: fields.get('ref_text') ?? null,
  })
}

/** Engine JSON body for a request; the engine saves a wav for every success. */
export function toEngineJson(input: SpeechInput, format: SpeechFormat, sse: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    input: input.input,
    response_format: format,
    stream_format: sse ? 'sse' : 'audio',
  }
  if (input.voice) body.voice = input.voice
  if (input.instructions) body.instructions = input.instructions
  if (input.cfgScale !== null) body.cfg_scale = input.cfgScale
  if (input.seed !== null) body.seed = input.seed
  return body
}
