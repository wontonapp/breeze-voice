import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

import type { Output, OutputKind, SpeechFormat } from '@breeze/shared'
import { OUTPUT_KINDS, SPEECH_FORMATS } from '@breeze/shared'
import { TRANSCODE, transcode, fileSize } from './media.js'

export class OutputNotFoundError extends Error {}
export class OutputGoneError extends Error {}

interface Sidecar {
  mode?: string
  text?: string
  seed?: number
  cfg_scale?: number
  created?: number
}

interface Meta {
  owner?: string
  voice?: string | null
  instructions?: string
  format?: SpeechFormat
  starred?: boolean
}

export interface OutputStream {
  stream: ReturnType<typeof createReadStream>
  mime: string
  bytes: number
}

interface Entry {
  id: string
  wav: string
  owner?: string
  kind: OutputKind
  text: string
  voice: string | null
  createdAt: number
  bytes: number
  formats: SpeechFormat[]
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const META_SUFFIX = '.meta.json'

export interface OutputQuery {
  q?: string
  kind?: string
  cursor?: string
  limit?: number
}

/**
 * The engine writes `<name>.wav` plus a `.json` sidecar; this store adds gateway
 * metadata, lazily cached transcodes, cursor paging and byte-cap eviction.
 */
export class OutputStore {
  #cache: string

  constructor(
    private readonly dir: string,
    private readonly maxBytes: number,
  ) {
    this.#cache = path.join(dir, '.cache')
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    await mkdir(this.#cache, { recursive: true })
  }

  async list(query: OutputQuery, owner?: string): Promise<{ outputs: Output[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200)
    const all = await this.#scan()
    const needle = query.q?.trim().toLowerCase()
    const kinds = query.kind && query.kind !== 'all' ? query.kind.split(',').filter(Boolean) : []
    const cursor = query.cursor ? decodeCursor(query.cursor) : null

    const filtered = all.filter((entry) => {
      if (owner && entry.owner !== owner) return false
      if (cursor) {
        if (entry.createdAt > cursor.created) return false
        if (entry.createdAt === cursor.created && entry.id >= cursor.id) return false
      }
      if (kinds.length > 0 && !kinds.includes(entry.kind)) return false
      if (needle) {
        const hay = `${entry.id} ${entry.text} ${entry.voice ?? ''}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })

    const page = filtered.slice(0, limit)
    const last = page.at(-1)
    const more = filtered.length > limit && last
    return {
      outputs: await Promise.all(page.map((entry) => this.#toOutput(entry))),
      nextCursor: more ? encodeCursor(last!.createdAt, last!.id) : null,
    }
  }

  async #scan(): Promise<Entry[]> {
    const entries = await readdir(this.dir, { withFileTypes: true }).catch(() => [])
    const out: Entry[] = []
    const ids = new Set<string>()
    for (const dirent of entries) {
      if (!dirent.isFile() || !dirent.name.endsWith('.wav')) continue
      const id = dirent.name.slice(0, -4)
      if (!ID_PATTERN.test(id)) continue
      ids.add(id)
      try {
        out.push(await this.#entry(id))
      } catch {
        // deleted between the listing and the stat
      }
    }
    out.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    return out
  }

  async #entry(id: string): Promise<Entry> {
    const wav = path.join(this.dir, `${id}.wav`)
    const info = await lstat(wav).catch(() => null)
    if (!info || !info.isFile()) throw new OutputNotFoundError('没有这条记录')
    let sidecar: Sidecar = {}
    try {
      sidecar = JSON.parse(await readFile(`${wav}.json`, 'utf8')) as Sidecar
    } catch {
      /* 没有 sidecar 的老文件也能列出来 */
    }
    const meta = await this.#meta(id)
    const kind = (OUTPUT_KINDS as string[]).includes(sidecar.mode ?? '') ? (sidecar.mode as OutputKind) : 'converted'
    return {
      id,
      wav,
      owner: meta.owner,
      kind,
      text: sidecar.text ?? '',
      voice: meta.voice ?? null,
      createdAt: Number(sidecar.created) > 0 ? Number(sidecar.created) * 1000 : info.mtimeMs,
      bytes: info.size,
      formats: await this.#formats(id),
    }
  }

  async #meta(id: string): Promise<Meta> {
    try {
      return JSON.parse(await readFile(path.join(this.dir, `${id}${META_SUFFIX}`), 'utf8')) as Meta
    } catch {
      return {}
    }
  }

  async #formats(id: string): Promise<SpeechFormat[]> {
    const formats: SpeechFormat[] = ['wav']
    for (const format of SPEECH_FORMATS) {
      if (format === 'wav') continue
      const exists = await stat(path.join(this.#cache, `${id}.${TRANSCODE[format].ext}`)).then(
        () => true,
        () => false,
      )
      if (exists) formats.push(format)
    }
    return formats
  }

  async #toOutput(entry: Entry): Promise<Output> {
    return {
      id: entry.id,
      kind: entry.kind,
      text: entry.text,
      voice: entry.voice,
      format: 'wav',
      formats: entry.formats,
      durationSec: Math.round((entry.bytes / 2 / 24_000) * 10) / 10,
      bytes: entry.bytes,
      createdAt: entry.createdAt,
      starred: (await this.#meta(entry.id)).starred ?? false,
    }
  }

  async writeMeta(id: string, meta: Meta): Promise<void> {
    const file = path.join(this.dir, `${id}${META_SUFFIX}`)
    const tmp = `${file}.${randomUUID()}.tmp`
    const current = await this.#meta(id)
    await writeFile(tmp, JSON.stringify({ ...current, ...meta }))
    await rename(tmp, file)
  }

  async get(id: string, owner?: string): Promise<Output> {
    const entry = await this.#entry(this.#checkId(id))
    this.#checkOwner(entry, owner)
    return this.#toOutput(entry)
  }

  #checkOwner(entry: Entry, owner?: string): void {
    if (owner && entry.owner !== owner) throw new OutputNotFoundError('没有这条记录')
  }

  async pathFor(id: string, format: SpeechFormat, speed: number, owner?: string): Promise<{ file: string; mime: string }> {
    this.#checkId(id)
    const wav = path.join(this.dir, `${id}.wav`)
    const entry = await this.#entry(id)
    this.#checkOwner(entry, owner)
    if (format === 'wav' && speed === 1) return { file: wav, mime: TRANSCODE.wav.mime }

    const suffix = speed !== 1 ? `speed-${speed}.${TRANSCODE[format].ext}` : TRANSCODE[format].ext
    const target = path.join(this.#cache, `${id}.${suffix}`)
    await this.#ensureVariant(target, wav, format, speed)
    return { file: target, mime: TRANSCODE[format].mime }
  }

  async #ensureVariant(target: string, wav: string, format: SpeechFormat, speed: number): Promise<void> {
    const exists = await stat(target).then(
      (info) => info.size > 0,
      () => false,
    )
    if (exists) return
    const bytes = await transcode(await readFile(wav), 'wav', format, speed)
    const tmp = `${target}.${randomUUID()}.tmp`
    await writeFile(tmp, bytes)
    await rename(tmp, target)
    await this.pruneVariants()
  }

  async delete(id: string, owner?: string): Promise<void> {
    this.#checkId(id)
    if (owner) this.#checkOwner(await this.#entry(id), owner)
    const entries = await readdir(this.dir).catch(() => [] as string[])
    for (const name of entries) {
      if (name === `${id}.wav` || (name.startsWith(`${id}.`) && name.endsWith('.json'))) {
        await rm(path.join(this.dir, name), { force: true })
      }
    }
    const cached = await readdir(this.#cache).catch(() => [] as string[])
    for (const name of cached) {
      if (name.startsWith(`${id}.`)) await rm(path.join(this.#cache, name), { force: true })
    }
  }

  /** Drops variants without a wav and enforces the variant byte cap, newest kept. */
  async pruneVariants(): Promise<void> {
    const names = await readdir(this.#cache).catch(() => [] as string[])
    const audio = new Map<string, { file: string; bytes: number; mtime: number }[]>()
    for (const name of names) {
      const ext = path.extname(name).slice(1) as SpeechFormat
      if (!SPEECH_FORMATS.includes(ext)) continue
      const id = name.slice(0, name.indexOf('.'))
      const info = await stat(path.join(this.#cache, name)).catch(() => null)
      if (!info) continue
      const list = audio.get(id) ?? []
      list.push({ file: path.join(this.#cache, name), bytes: info.size, mtime: info.mtimeMs })
      audio.set(id, list)
    }
    const all: { file: string; bytes: number; mtime: number }[] = []
    for (const [id, variants] of audio) {
      if (!(await stat(path.join(this.dir, `${id}.wav`)).catch(() => null))) {
        for (const variant of variants) await rm(variant.file, { force: true })
        continue
      }
      all.push(...variants)
    }
    all.sort((a, b) => b.mtime - a.mtime)
    let total = all.reduce((sum, item) => sum + item.bytes, 0)
    for (let i = all.length - 1; i >= 0 && total > this.maxBytes; i--) {
      total -= all[i]!.bytes
      await rm(all[i]!.file, { force: true })
    }
  }

  /** Deletes the oldest wavs until the folder fits; the engine also prunes, this covers gateway-only files. */
  async pruneWavs(keep: number): Promise<void> {
    const names = (await readdir(this.dir).catch(() => [] as string[]))
      .filter((name) => name.endsWith('.wav') && ID_PATTERN.test(name.slice(0, -4)))
      .sort()
    while (names.length > keep) {
      const name = names.shift()
      if (!name) break
      await this.delete(name.slice(0, -4))
    }
  }

  async stream(id: string, format: SpeechFormat, speed: number, owner?: string): Promise<OutputStream> {
    const { file, mime } = await this.pathFor(id, format, speed, owner)
    return { stream: createReadStream(file), mime, bytes: await fileSize(file) }
  }

  #checkId(id: string): string {
    if (!ID_PATTERN.test(id) || id.includes('..')) throw new OutputNotFoundError('记录编号不对')
    return id
  }
}

function encodeCursor(created: number, id: string): string {
  return Buffer.from(`${created}|${id}`).toString('base64url')
}

function decodeCursor(cursor: string): { created: number; id: string } {
  const [created, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|')
  return { created: Number(created) || 0, id: id || '' }
}
