import { spawn } from 'node:child_process'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import type { SpeechFormat } from '@breeze/shared'

const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg'
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe'

export class MediaError extends Error {}

function run(bin: string, args: string[], timeoutMs = 180_000): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 64_000) stderr = stderr.slice(-32_000)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new MediaError(`${bin} 跑不起来：${error.message}`))
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr })
      else reject(new MediaError(`${bin} 失败（${code}）：${stderr.trim().split('\n').slice(-3).join(' ')}`))
    })
  })
}

const SUFFIXES = new Set(['.wav', '.mp3', '.m4a', '.mp4', '.aac', '.flac', '.ogg', '.oga', '.opus', '.webm', '.mkv', '.mov'])

// container names ffprobe prints for the audio-only formats we accept
const FORMATS = new Set(['wav', 'mp3', 'mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'ogg', 'flac', 'aac', 'matroska', 'webm'])
const REFUSED = ['hls', 'm3u8', 'concat', 'dash', 'sdp']

export function inputSuffix(filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, '')
  return SUFFIXES.has(ext) ? ext : '.bin'
}

export interface InspectedAudio {
  wav: Buffer
  seconds: number
}

/**
 * Validates an uploaded recording before decoding it: known container, one
 * audio stream, sane duration, file protocol only. Returns mono 24 kHz wav.
 */
export async function inspectAudio(input: Buffer, filename: string, maxSeconds: number): Promise<InspectedAudio> {
  const suffix = inputSuffix(filename)
  if (suffix === '.bin') throw new MediaError('不认识的音频格式')
  const dir = tmpdir()
  const id = randomUUID()
  const source = path.join(dir, `breeze-in-${id}${suffix}`)
  const target = path.join(dir, `breeze-out-${id}.wav`)
  await writeFile(source, input)
  try {
    const { stdout } = await run(FFPROBE, [
      '-v', 'error',
      '-protocol_whitelist', 'file',
      '-select_streams', 'a:0',
      '-show_entries', 'format=format_name,duration',
      '-show_entries', 'stream=codec_type',
      '-of', 'json',
      source,
    ], 30_000)
    const info = JSON.parse(stdout.toString() || '{}') as {
      format?: { format_name?: string; duration?: string }
      streams?: { codec_type?: string }[]
    }
    if (!info.streams?.some((stream) => stream.codec_type === 'audio')) throw new MediaError('文件里没有音轨')
    const names = (info.format?.format_name ?? '').split(',').filter(Boolean)
    if (names.length === 0 || REFUSED.some((name) => names.includes(name))) throw new MediaError('只收普通音频文件')
    if (!names.some((name) => FORMATS.has(name))) throw new MediaError('不认识的音频格式')
    const declared = Number(info.format?.duration)
    if (Number.isFinite(declared) && declared > maxSeconds + 0.5) {
      throw new MediaError(`录音太长，最多 ${Math.round(maxSeconds)} 秒`)
    }

    await run(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-protocol_whitelist', 'file',
      '-i', source,
      '-vn', '-sn', '-dn', '-t', String(Math.ceil(maxSeconds) + 1),
      '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le',
      target,
    ])
    const wav = await readFile(target)
    // Streamed WebM often has no container duration; trust the decoded length.
    const seconds = Math.max(0, (wav.length - 44) / 2 / 24_000)
    if (seconds <= 0) throw new MediaError('文件里没有音频')
    if (seconds > maxSeconds + 0.75) throw new MediaError(`录音太长，最多 ${Math.round(maxSeconds)} 秒`)
    return { wav, seconds }
  } finally {
    await unlink(source).catch(() => {})
    await unlink(target).catch(() => {})
  }
}

export const TRANSCODE = {
  mp3: { codec: 'libmp3lame', mime: 'audio/mpeg', ext: 'mp3' },
  wav: { codec: 'pcm_s16le', mime: 'audio/wav', ext: 'wav' },
  opus: { codec: 'libopus', mime: 'audio/ogg', ext: 'opus' },
  aac: { codec: 'aac', mime: 'audio/aac', ext: 'aac' },
  flac: { codec: 'flac', mime: 'audio/flac', ext: 'flac' },
  pcm: { codec: 'pcm_s16le', mime: 'audio/pcm', ext: 'pcm' },
} satisfies Record<SpeechFormat, { codec: string; mime: string; ext: string }>

/** Converts engine PCM or wav into a requested container, with optional atempo speed. */
export async function transcode(input: Buffer, from: SpeechFormat, to: SpeechFormat, speed: number): Promise<Buffer> {
  if (to === from && speed === 1) return input
  if (to === 'pcm') {
    if (from === 'pcm' && speed === 1) return input
    const wav = await transcode(input, from, 'wav', speed)
    return wav.subarray(44)
  }

  const dir = tmpdir()
  const id = randomUUID()
  const source = path.join(dir, `breeze-in-${id}.${TRANSCODE[from].ext === 'opus' ? 'ogg' : TRANSCODE[from].ext}`)
  const target = path.join(dir, `breeze-out-${id}.${TRANSCODE[to].ext}`)
  await writeFile(source, input)
  const filters: string[] = []
  if (speed !== 1) {
    let left = speed
    while (left > 2) {
      filters.push('atempo=2')
      left /= 2
    }
    while (left < 0.5) {
      filters.push('atempo=0.5')
      left /= 0.5
    }
    filters.push(`atempo=${left.toFixed(4)}`)
  }
  const args = ['-hide_banner', '-loglevel', 'error', '-y']
  if (from === 'pcm') args.push('-f', 's16le', '-ar', '24000', '-ac', '1')
  args.push('-i', source, '-ac', '1', '-ar', '24000')
  if (filters.length > 0) args.push('-filter:a', filters.join(','))
  if (to === 'mp3') args.push('-b:a', '96k')
  if (to === 'opus') args.push('-b:a', '64k', '-f', 'ogg')
  if (to === 'aac') args.push('-b:a', '96k')
  args.push('-c:a', TRANSCODE[to].codec, target)
  try {
    await run(FFMPEG, args)
    return await readFile(target)
  } finally {
    await unlink(source).catch(() => {})
    await unlink(target).catch(() => {})
  }
}

export async function fileDurationFromBytes(bytes: number, sampleRate = 24_000): Promise<number> {
  return bytes / 2 / sampleRate
}

export async function fileSize(file: string): Promise<number> {
  return (await stat(file)).size
}

/** A streamed wav header with unknown lengths; players read until eof. */
export function wavHeader(sampleRate = 24_000): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(0xffffffff, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(0xffffffff, 40)
  return header
}

/** Rewrites the two lengths in a wav so players show the right duration. */
export function fixWavHeader(buffer: Buffer): Buffer {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') return buffer
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.writeUInt32LE(buffer.length - 44, 40)
  return buffer
}
