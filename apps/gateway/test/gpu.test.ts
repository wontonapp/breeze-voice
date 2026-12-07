import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fixture, INTERNAL, KEY, speak, startStack, until, type Stack } from './helpers.js'

let stack: Stack

beforeAll(async () => {
  process.env.FAKE_SPEECH_DELAY_MS = '400'
  stack = await startStack()
})

afterAll(async () => {
  await stack.close()
})

describe('gpu yield', () => {
  it('releases the model while a clip is running', async () => {
    const running = speak(stack, { input: '一段比较慢的话，等它说到一半。'.repeat(3), response_format: 'wav' })
    await until(async () => ((await (await fetch(`${stack.base}/health`)).json()) as { busy: boolean }).busy)

    const started = Date.now()
    const res = await fetch(`${stack.base}/internal/gpu/yield`, {
      method: 'POST',
      headers: { 'x-internal-token': INTERNAL },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { released: boolean; waitedMs: number }
    expect(body.released).toBe(true)
    expect(Date.now() - started).toBeLessThan(10_000)

    const health = (await (await fetch(`${stack.base}/health`)).json()) as { loaded: boolean; busy: boolean }
    expect(health.loaded).toBe(false)
    expect(health.busy).toBe(false)
    await running.catch(() => null)
  })

  it('answers immediately when the engine is already gone', async () => {
    await stack.ctx.engine.stop(true)
    const started = Date.now()
    const res = await fetch(`${stack.base}/internal/gpu/yield`, {
      method: 'POST',
      headers: { 'x-internal-token': INTERNAL },
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { released: boolean }).released).toBe(true)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('aborts a long stream well before it would finish', async () => {
    process.env.FAKE_SPEECH_DELAY_MS = '4000'
    const slow = await startStack()
    try {
      const running = speak(slow, { input: '很长的流式句子'.repeat(20), response_format: 'wav' })
      await until(async () => ((await (await fetch(`${slow.base}/health`)).json()) as { busy: boolean }).busy)
      const res = await running
      const started = Date.now()
      const yielded = await fetch(`${slow.base}/internal/gpu/yield`, { method: 'POST', headers: { 'x-internal-token': INTERNAL } })
      expect(((await yielded.json()) as { released: boolean; forced: boolean })).toMatchObject({ released: true, forced: false })
      expect(Date.now() - started).toBeLessThan(3_000)
      const bodyAt = Date.now()
      await res.arrayBuffer().catch(() => Buffer.alloc(0))
      expect(Date.now() - bodyAt).toBeLessThan(3_000)
    } finally {
      process.env.FAKE_SPEECH_DELAY_MS = '400'
      await slow.close()
    }
  })

  it('returns 503 when yielded inside the metadata window', async () => {
    process.env.FAKE_SPEECH_DELAY_MS = '4000'
    const slow = await startStack()
    try {
      const original = slow.ctx.store.writeMeta.bind(slow.ctx.store)
      let inWindow = (): void => {}
      const window = new Promise<void>((resolve) => { inWindow = resolve })
      slow.ctx.store.writeMeta = async (...args) => {
        inWindow()
        await new Promise((resolve) => setTimeout(resolve, 500))
        return original(...args)
      }
      const running = speak(slow, { input: '还没出声', response_format: 'wav' })
      await until(async () => ((await (await fetch(`${slow.base}/health`)).json()) as { busy: boolean }).busy)
      await window
      const started = Date.now()
      await fetch(`${slow.base}/internal/gpu/yield`, { method: 'POST', headers: { 'x-internal-token': INTERNAL } })
      const res = await running
      expect(res.status).toBe(503)
      expect(Date.now() - started).toBeLessThan(3_000)
    } finally {
      process.env.FAKE_SPEECH_DELAY_MS = '400'
      await slow.close()
    }
  })

  it('kills a stuck child instead of reporting it released', async () => {
    const stuck = await startStack({ env: { YIELD_GRACE_SEC: '2' } })
    try {
      await speak(stuck, { input: '先起来', response_format: 'wav' }).then((res) => res.arrayBuffer())
      const pid = stuck.ctx.engine.pid
      expect(pid).toBeTruthy()
      process.kill(pid!, 'SIGSTOP')
      const res = await fetch(`${stuck.base}/internal/gpu/yield`, { method: 'POST', headers: { 'x-internal-token': INTERNAL } })
      const body = (await res.json()) as { released: boolean; forced: boolean }
      expect(body).toMatchObject({ released: true, forced: true })
      expect(stuck.ctx.engine.pid).toBeNull()
      expect(() => process.kill(pid!, 0)).toThrow()
    } finally {
      await stuck.close()
    }
  })

  it('loads again on the next request', async () => {
    const res = await speak(stack, { input: '再来一句', response_format: 'wav' })
    expect(res.status).toBe(200)
    expect((await (await fetch(`${stack.base}/health`)).json() as { loaded: boolean }).loaded).toBe(true)
  })

  it('exposes an API-key variant for the settings page', async () => {
    const res = await fetch(`${stack.base}/v1/system/gpu/unload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
    })
    expect(res.status).toBe(200)
    const loaded = (await (await fetch(`${stack.base}/v1/system/gpu/load`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
    })).json()) as { loaded: boolean }
    expect(loaded.loaded).toBe(true)
  })
})

describe('voice files', () => {
  it('deletes the .breeze file with the voice', async () => {
    const m4a = fixture(stack.dir, 'm4a')
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(m4a))]), 'voice.m4a')
    form.set('name', 'temp-voice')
    form.set('ref_text', '参考原文')
    form.set('description', '临时')
    const created = await fetch(`${stack.base}/v1/voices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
      body: form,
    })
    expect(created.status).toBe(201)
    const file = path.join(stack.ctx.config.voicesDir, 'temp-voice.breeze')
    await stat(file)

    const del = await fetch(`${stack.base}/v1/voices/temp-voice`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${KEY}` },
    })
    expect(del.status).toBe(200)
    await expect(stat(file)).rejects.toThrow()
  })
})
