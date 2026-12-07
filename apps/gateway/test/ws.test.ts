import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'

import { startStack, type Stack } from './helpers.js'

let stack: Stack

beforeAll(async () => {
  stack = await startStack()
})

afterAll(async () => {
  await stack.close()
})

describe('GET /ws', () => {
  it('tunnels a session to the engine', async () => {
    const socket = new WebSocket(stack.ws)
    const events: string[] = []
    let audio = 0

    await new Promise<void>((resolve, reject) => {
      socket.on('open', resolve)
      socket.on('error', reject)
    })

    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        audio += (data as Buffer).length
        return
      }
      events.push((JSON.parse(data.toString()) as { type: string }).type)
    })

    await new Promise<void>((resolve, reject) => {
      socket.on('message', (data, isBinary) => {
        if (!isBinary && (JSON.parse(data.toString()) as { type: string }).type === 'ready') resolve()
      })
      socket.on('error', reject)
    })

    socket.send(JSON.stringify({ type: 'start', voice_id: null }))
    socket.send(JSON.stringify({ type: 'text', text: '说一句话。' }))
    socket.send(JSON.stringify({ type: 'end', text: '' }))

    await new Promise<void>((resolve, reject) => {
      socket.on('message', (data, isBinary) => {
        if (!isBinary && (JSON.parse(data.toString()) as { type: string }).type === 'done') resolve()
      })
      socket.on('error', reject)
    })

    expect(events).toContain('started')
    expect(events).toContain('speaking')
    expect(events).toContain('done')
    expect(audio).toBeGreaterThan(1000)
    socket.close()
  })

  it('keeps frames sent before the upstream opens', async () => {
    const socket = new WebSocket(stack.ws)
    const events: string[] = []
    let audio = 0
    socket.on('open', () => {
      socket.send(JSON.stringify({ type: 'start', voice_id: null }))
      socket.send(JSON.stringify({ type: 'end', text: '马上发送。' }))
    })
    await new Promise<void>((resolve, reject) => {
      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          audio += (data as Buffer).length
          return
        }
        const type = (JSON.parse(data.toString()) as { type: string }).type
        events.push(type)
        if (type === 'done') resolve()
      })
      socket.on('error', reject)
    })
    expect(events).toContain('started')
    expect(audio).toBeGreaterThan(1000)
    socket.close()
  })

  it('refuses a socket without a token', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${new URL(stack.base).port}/ws`)
    const status = await new Promise<number>((resolve) => {
      socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
      socket.on('error', () => resolve(0))
    })
    expect(status).toBe(401)
  })
})
