import type { FastifyRequest } from 'fastify'
import WebSocket, { type RawData } from 'ws'

import type { GatewayContext } from '../context.js'

/** Frames that arrived while the engine or upstream socket was still opening. */
interface Frame {
  data: RawData
  isBinary: boolean
}

/**
 * Same-origin tunnel to the engine's websocket. The browser never sees the
 * engine port; auth rides on the query token checked before the upgrade.
 */
export async function wsHandler(ctx: GatewayContext, socket: WebSocket, req: FastifyRequest): Promise<void> {
  const { engine, log } = ctx
  let upstream: WebSocket | null = null
  let closed = false
  let untrack = () => {}
  const buffered: Frame[] = []
  let bufferedBytes = 0
  const bufferedLimit = 200
  const byteLimit = 16 * 1024 * 1024

  const close = (code: number, reason: string) => {
    if (closed) return
    closed = true
    try {
      socket.close(code, reason.slice(0, 120))
    } catch {
      /* already gone */
    }
    upstream?.close()
  }

  // registered before the slow start so a client leaving early is noticed
  socket.on('close', () => {
    closed = true
    untrack()
    upstream?.close()
  })
  socket.on('error', () => {
    closed = true
    untrack()
    upstream?.close()
  })
  socket.on('message', (data, isBinary) => {
    if (upstream?.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary })
      return
    }
    const size = Array.isArray(data) ? data.reduce((sum, chunk) => sum + chunk.length, 0) : data.byteLength
    if (buffered.length >= bufferedLimit || bufferedBytes + size > byteLimit) {
      close(1013, '引擎启动慢，先断开重连')
      return
    }
    buffered.push({ data, isBinary })
    bufferedBytes += size
  })

  try {
    await engine.start()
  } catch (error) {
    close(1011, (error as Error).message)
    return
  }
  if (closed) return

  upstream = new WebSocket(engine.wsUrl, { maxPayload: 4 * 1024 * 1024 })
  untrack = engine.trackSocket(upstream)

  upstream.on('open', () => {
    for (const frame of buffered.splice(0)) {
      if (upstream?.readyState === WebSocket.OPEN) upstream.send(frame.data, { binary: frame.isBinary })
    }
    bufferedBytes = 0
  })
  upstream.on('message', (data, isBinary) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(data, { binary: isBinary })
  })
  upstream.on('error', (error) => {
    log(`[ws] 上游错误：${error.message}`)
    close(1011, '语音引擎连接失败')
  })
  upstream.on('close', () => {
    untrack()
    close(1000, '语音引擎断开了')
  })
  req.log.debug('ws open')
}
