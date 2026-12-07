import type { FastifyReply, FastifyRequest } from 'fastify'

import type { GatewayContext } from '../context.js'
import { sendError } from '../api-errors.js'

export async function internalStatus(ctx: GatewayContext, _req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const status = await ctx.engine.status()
  await reply.send({
    ...status,
    gpuMode: ctx.config.gpuMode,
    idleReleaseSec: ctx.config.idleReleaseSec,
    queue: ctx.queue.length,
    active: ctx.queue.active,
    holds: ctx.queue.holds,
    yielding: ctx.engine.yielding,
  })
}

export async function internalYield(ctx: GatewayContext, _req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (ctx.engine.yielding) {
    await reply.code(409).send({ released: false, reason: '已经在退让' })
    return
  }
  const result = await ctx.engine.yieldGpu()
  if (!result.released) {
    await reply.code(503).send({ ...result, reason: '无法确认显存已释放' })
    return
  }
  await reply.send(result)
}

export async function internalWarm(ctx: GatewayContext, _req: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await ctx.engine.ensureReady()
    await reply.send({ loaded: true })
  } catch (error) {
    await sendError(reply, 503, (error as Error).message, 'server_error')
  }
}

export async function internalUnload(ctx: GatewayContext, _req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const released = await ctx.engine.unload()
  if (!released) {
    const health = await ctx.engine.health(true)
    if (health?.busy) {
      await reply.code(409).send({ released: false, reason: '引擎在忙，用 /internal/gpu/yield 可以打断' })
      return
    }
  }
  if (!released) {
    await reply.code(503).send({ released, reason: '无法确认显存已释放' })
    return
  }
  await reply.send({ released })
}
