import { mkdir } from 'node:fs/promises'

import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import formbody from '@fastify/formbody'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import websocket from '@fastify/websocket'

import type { ApiErrorBody, GatewayHealth } from '@breeze/shared'
import { requireApi, requireInternal } from './auth.js'
import { seedPresets } from './presets.js'
import type { GatewayContext } from './context.js'
import { speechHandler } from './routes/speech.js'
import { createVoice, deleteVoice, listVoices, patchVoice } from './routes/voices.js'
import { deleteOutput, getOutput, listOutputs, outputFile, patchOutput } from './routes/outputs.js'
import { convertHandler } from './routes/convert.js'
import { internalStatus, internalUnload, internalWarm, internalYield } from './routes/internal.js'
import { wsHandler } from './routes/ws.js'

export async function buildApp(ctx: GatewayContext): Promise<FastifyInstance> {
  const { config, engine, queue, store, log } = ctx
  const app = Fastify({
    bodyLimit: 1024 * 1024,
    trustProxy: Boolean(process.env.TRUST_PROXY),
    logger: { level: process.env.LOG_LEVEL || 'info' },
  })

  const apiAuth = requireApi(config)
  const internalAuth = requireInternal(config)

  await mkdir(config.dataDir, { recursive: true })
  await store.init()
  const presets = await seedPresets(config.voicesDir, config.presetsDir).catch(() => [])
  if (presets.length > 0) log(`[presets] 补了 ${presets.length} 个自带声音`)

  await app.register(multipart, {
    limits: { fileSize: config.uploadMaxBytes, files: 3, fields: 24, parts: 32 },
  })
  await app.register(formbody)
  await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } })

  app.addHook('onResponse', async (req) => {
    req.releaseHold?.()
  })

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "font-src 'self'",
      "connect-src 'self' ws: wss:",
      "worker-src 'self'",
      "manifest-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '))
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Permissions-Policy', 'microphone=(self)')
    return payload
  })

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return
    reply.header('Access-Control-Allow-Origin', '*')
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Api-Key')
    reply.header('Access-Control-Expose-Headers', 'X-Output-Id, X-Sample-Rate')
    if (req.method === 'OPTIONS') reply.code(204).send()
  })

  app.setErrorHandler((error: FastifyError, req, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500
    if (status >= 500) app.log.error({ err: error, url: req.url }, 'request failed')
    const body: ApiErrorBody = {
      error: {
        message: status === 413 ? '请求体太大' : error.message || '服务器出错',
        type: status >= 500 ? 'server_error' : 'invalid_request_error',
        param: null,
        code: null,
      },
    }
    void reply.code(status).send(body)
  })

  app.get('/health', async (_req, reply): Promise<GatewayHealth> => {
    const status = await engine.status()
    if (!status.up) reply.code(503)
    return {
      status: status.up ? 'ok' : 'degraded',
      engine: status.up ? 'up' : 'down',
      loaded: status.loaded,
      busy: status.busy,
      idleSeconds: status.idleSeconds,
      gpuMode: config.gpuMode,
      queue: queue.length,
      version: config.version,
    }
  })
  app.get('/healthz', async () => ({ status: 'ok' }))

  app.get('/v1/models', { preHandler: apiAuth }, async () => ({
    object: 'list',
    data: [{ id: 'breeze-tts-2', object: 'model', created: 1_760_000_000, owned_by: 'breeze-voice' }],
  }))

  app.post('/v1/audio/speech', { preHandler: apiAuth }, (req, reply) => speechHandler(ctx, req, reply))
  app.post('/v1/audio/convert', { preHandler: apiAuth }, (req, reply) => convertHandler(ctx, req, reply))

  app.get('/v1/voices', { preHandler: apiAuth }, (req, reply) => listVoices(ctx, req, reply))
  app.post('/v1/voices', { preHandler: apiAuth }, (req, reply) => createVoice(ctx, req, reply))
  app.patch('/v1/voices/:id', { preHandler: apiAuth }, (req, reply) => patchVoice(ctx, req, reply))
  app.delete('/v1/voices/:id', { preHandler: apiAuth }, (req, reply) => deleteVoice(ctx, req, reply))

  app.get('/v1/outputs', { preHandler: apiAuth }, (req, reply) => listOutputs(ctx, req, reply))
  app.get('/v1/outputs/:id', { preHandler: apiAuth }, (req, reply) => getOutput(ctx, req, reply))
  app.patch('/v1/outputs/:id', { preHandler: apiAuth }, (req, reply) => patchOutput(ctx, req, reply))
  app.delete('/v1/outputs/:id', { preHandler: apiAuth }, (req, reply) => deleteOutput(ctx, req, reply))
  app.get('/v1/outputs/:id/file', { preHandler: apiAuth }, (req, reply) => outputFile(ctx, req, reply))

  app.post('/v1/system/gpu/unload', { preHandler: apiAuth }, async (_req, reply) => {
    if (engine.yielding) return reply.code(409).send({ released: false, reason: '已经在退让' })
    const result = await engine.yieldGpu()
    if (!result.released) return reply.code(503).send({ ...result, reason: '无法确认显存已释放' })
    return result
  })
  app.post('/v1/system/gpu/load', { preHandler: apiAuth }, async () => {
    await engine.ensureReady()
    return { loaded: true }
  })

  app.get('/internal/gpu/status', { preHandler: internalAuth }, (req, reply) => internalStatus(ctx, req, reply))
  app.post('/internal/gpu/yield', { preHandler: internalAuth }, (req, reply) => internalYield(ctx, req, reply))
  app.post('/internal/gpu/unload', { preHandler: internalAuth }, (req, reply) => internalUnload(ctx, req, reply))
  app.post('/internal/gpu/warm', { preHandler: internalAuth }, (req, reply) => internalWarm(ctx, req, reply))

  app.get('/ws', { websocket: true, preValidation: apiAuth }, (socket, req) => {
    void wsHandler(ctx, socket, req)
  })

  if (config.webDir) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
      },
    })
  }

  app.setNotFoundHandler(async (req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/v1/') && !req.url.startsWith('/internal/') && config.webDir) {
      return reply.type('text/html').sendFile('index.html')
    }
    return reply.code(404).send({ error: { message: '没有这个接口', type: 'invalid_request_error' } })
  })

  return app
}
