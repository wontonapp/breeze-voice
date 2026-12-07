/** 网关与工作台共用的接口形状。上游 Breeze 的字段在网关里翻译，页面只认这里。 */

export const SPEECH_FORMATS = ['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'] as const
export type SpeechFormat = (typeof SPEECH_FORMATS)[number]

export const SPEECH_TEXT_MAX = 4096
export const SPEED_MIN = 0.5
export const SPEED_MAX = 2
export const VOICE_NAME_MAX = 64
export const VOICE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/
export const VOICE_MIN_SECONDS = 2
export const VOICE_MAX_SECONDS = 120
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024

export type OutputKind = 'design' | 'direction' | 'clone' | 'converted'

export interface Voice {
  id: string
  name: string
  description: string
  refText: string
  seconds: number
  saved: boolean
  preset: boolean
  createdAt?: number
}

export interface VoicePatch {
  description?: string
}

export interface Output {
  id: string
  kind: OutputKind
  text: string
  voice: string | null
  format: SpeechFormat
  formats: SpeechFormat[]
  durationSec: number
  bytes: number
  createdAt: number
  starred: boolean
}

export interface OutputPage {
  outputs: Output[]
  nextCursor: string | null
}

export interface SpeechRequest {
  input: string
  voice?: string
  instructions?: string
  responseFormat?: SpeechFormat
  speed?: number
  cfgScale?: number
  seed?: number
  streamFormat?: 'audio' | 'sse'
  preview?: boolean
}

export interface EngineHealth {
  status: 'ok'
  sample_rate: number
  ws_port: number
  loaded: boolean
  busy: boolean
  idle_seconds: number
  progress?: number | null
  eta_seconds?: number | null
}

export interface GatewayHealth {
  status: 'ok' | 'degraded'
  engine: 'up' | 'down'
  loaded: boolean
  busy: boolean
  idleSeconds: number
  gpuMode: 'resident' | 'cooperative'
  queue: number
  version: string
}

export interface ApiErrorBody {
  error: {
    message: string
    type: string
    param: string | null
    code: string | null
  }
}

export const OUTPUT_KINDS: OutputKind[] = ['design', 'direction', 'clone', 'converted']

export const KIND_LABELS: Record<OutputKind, string> = {
  design: '设计',
  direction: '演绎',
  clone: '克隆',
  converted: '转换',
}

export const FORMAT_MIME: Record<SpeechFormat, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  pcm: 'audio/pcm',
}

export const FORMAT_LABELS: Record<SpeechFormat, string> = {
  mp3: 'MP3',
  wav: 'WAV',
  opus: 'Opus',
  aac: 'AAC',
  flac: 'FLAC',
  pcm: 'PCM',
}

/** 录音后给用户读的句子，保持 8–10 秒，带一点停顿和语气。 */
export const RECORD_SCRIPT =
  '第一次用这个声音，我想让它听起来自然一点。今天天气不错，路上的风也很轻，我们慢慢走回家吧。'
