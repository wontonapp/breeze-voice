import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

import type { FastifyReply, FastifyRequest } from 'fastify'

import { SPEECH_FORMATS, SPEED_MAX, SPEED_MIN, type SpeechFormat } from '@breeze/shared'
import type { GatewayContext } from '../context.js'
import { OutputGoneError, OutputNotFoundError } from '../outputs.js'
import { sendError } from '../api-errors.js'

const FORMAT_ALIASES: Record<string, SpeechFormat> = {
  mp3: 'mp3',
  wav: 'wav',
  opus: 'opus',
  ogg: 'opus',
  aac: 'aac',
  flac: 'flac',
  pcm: 'pcm',
}

export async function listOutputs(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const query = req.query as Record<string, string | undefined>
  const limit = query.limit ? Number(query.limit) : undefined
  const page = await ctx.store.list({
    q: query.q,
    kind: query.kind,
    cursor: query.cursor,
    limit: Number.isFinite(limit) ? limit : undefined,
  }, req.owner)
  await reply.send(page)
}

export async function getOutput(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  try {
    await reply.send(await ctx.store.get(id, req.owner))
  } catch (error) {
    await outputError(reply, error)
  }
}

export async function deleteOutput(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  try {
    await ctx.store.get(id, req.owner)
    await ctx.store.delete(id, req.owner)
    await reply.send({ id })
  } catch (error) {
    await outputError(reply, error)
  }
}

export async function patchOutput(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  const body = (req.body ?? {}) as { starred?: unknown }
  if (typeof body.starred !== 'boolean') {
    await sendError(reply, 400, 'starred 必须是 true 或 false')
    return
  }
  try {
    await ctx.store.get(id, req.owner)
    await ctx.store.writeMeta(id, { starred: body.starred })
    await reply.send(await ctx.store.get(id, req.owner))
  } catch (error) {
    await outputError(reply, error)
  }
}

export async function outputFile(ctx: GatewayContext, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = (req.params as { id: string }).id
  const query = req.query as Record<string, string | undefined>
  const format = FORMAT_ALIASES[String(query.format ?? 'wav').toLowerCase()]
  if (!format || !SPEECH_FORMATS.includes(format)) {
    await sendError(reply, 400, 'format 不对')
    return
  }
  const speed = query.speed ? Number(query.speed) : 1
  if (!Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
    await sendError(reply, 400, `speed 必须在 ${SPEED_MIN} 到 ${SPEED_MAX} 之间`)
    return
  }

  try {
    await ctx.store.get(id, req.owner)
    const { file, mime } = await ctx.store.pathFor(id, format, speed, req.owner)
    const info = await stat(file)
    const range = parseRange(req.headers.range, info.size)
    if (range === 'unsat') {
      reply.code(416)
      reply.header('Content-Range', `bytes */${info.size}`)
      await reply.send()
      return
    }
    reply.header('Content-Type', mime)
    reply.header('Accept-Ranges', 'bytes')
    reply.header('Cache-Control', 'private, max-age=86400')
    if (query.download === '1') reply.header('Content-Disposition', `attachment; filename="breeze-${id}.${format}"`)

    if (range) {
      reply.code(206)
      reply.header('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`)
      reply.header('Content-Length', String(range.end - range.start + 1))
      await reply.send(createReadStream(file, { start: range.start, end: range.end }))
      return
    }
    reply.header('Content-Length', String(info.size))
    await reply.send(createReadStream(file))
  } catch (error) {
    await outputError(reply, error)
  }
}

type ByteRange = { start: number; end: number }

function parseRange(header: string | undefined, size: number): ByteRange | 'unsat' | null {
  if (!header) return null
  // several ranges are answered with the whole file
  if (header.includes(',')) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'unsat'
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return 'unsat'
  if (size === 0) return 'unsat'
  if (!rawStart) {
    const length = Number(rawEnd)
    if (!Number.isFinite(length) || length === 0) return 'unsat'
    return { start: Math.max(size - length, 0), end: size - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1
  if (!Number.isFinite(start) || start >= size || end < start) return 'unsat'
  return { start, end }
}

async function outputError(reply: FastifyReply, error: unknown): Promise<void> {
  if (error instanceof OutputNotFoundError) await sendError(reply, 404, '没有这条记录')
  else if (error instanceof OutputGoneError) await sendError(reply, 410, error.message)
  else await sendError(reply, 502, (error as Error).message || '读取输出失败', 'server_error')
}
