import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { INTERNAL, KEY, speak, startStack, type Stack } from './helpers.js'

let stack: Stack

beforeAll(async () => {
  stack = await startStack()
})

afterAll(async () => {
  await stack.close()
})

describe('health before the engine starts', () => {
  it('answers 503 while the engine is down', async () => {
    const fresh = await startStack()
    try {
      const res = await fetch(`${fresh.base}/health`)
      expect(res.status).toBe(503)
      expect(((await res.json()) as { engine: string }).engine).toBe('down')
    } finally {
      await fresh.close()
    }
  })
})

describe('internal network allowlist', () => {
  let far: Stack

  beforeAll(async () => {
    far = await startStack({ env: { INTERNAL_ALLOW: '192.0.2.0/24' } })
  })

  afterAll(async () => {
    await far.close()
  })

  it('refuses an internal call from outside the allowlist', async () => {
    const res = await fetch(`${far.base}/internal/gpu/status`, { headers: { 'x-internal-token': INTERNAL } })
    expect(res.status).toBe(403)
  })
})

describe('auth', () => {
  it('refuses API calls without a key', async () => {
    const res = await fetch(`${stack.base}/v1/models`)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('Bearer')
  })

  it('refuses a wrong key', async () => {
    const res = await fetch(`${stack.base}/v1/models`, { headers: { authorization: 'Bearer wrong-key-000000' } })
    expect(res.status).toBe(401)
  })

  it('only takes the query key on media and socket URLs', async () => {
    const res = await fetch(`${stack.base}/v1/models?token=${KEY}`)
    expect(res.status).toBe(401)
  })

  it('sends basic security headers', async () => {
    const res = await fetch(`${stack.base}/health`)
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('takes the key from a query parameter for media URLs', async () => {
    const created = await speak(stack, { input: '下载用', response_format: 'wav' })
    const id = created.headers.get('x-output-id')!
    await created.arrayBuffer()
    const res = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav&token=${KEY}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
  })

  it('keeps health public but describes the engine', async () => {
    const res = await fetch(`${stack.base}/health`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { engine: string; gpuMode: string }
    expect(body.engine).toBe('up')
    expect(body.gpuMode).toBe('cooperative')
  })

  it('guards the internal yield with its own token', async () => {
    expect((await fetch(`${stack.base}/internal/gpu/yield`, { method: 'POST' })).status).toBe(401)
    const ok = await fetch(`${stack.base}/internal/gpu/yield`, {
      method: 'POST',
      headers: { 'x-internal-token': INTERNAL },
    })
    expect(ok.status).toBe(200)
  })
})
