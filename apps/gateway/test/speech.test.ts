import { readFile } from 'node:fs/promises'

import { beforeAll, afterAll, describe, expect, it } from 'vitest'

import { fixture, KEY2, speak, startStack, type Stack } from './helpers.js'

let stack: Stack
let refM4a: string

beforeAll(async () => {
  process.env.FAKE_SPEECH_DELAY_MS = '120'
  stack = await startStack()
  refM4a = fixture(stack.dir, 'm4a')
})

afterAll(async () => {
  await stack.close()
})

describe('POST /v1/audio/speech', () => {
  it('returns wav and keeps an output', async () => {
    const res = await speak(stack, { input: '你好，世界。', response_format: 'wav', seed: 7 })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
    const id = res.headers.get('x-output-id')
    expect(id).toBeTruthy()
    const body = Buffer.from(await res.arrayBuffer())
    expect(body.toString('ascii', 0, 4)).toBe('RIFF')
    expect(body.length).toBeGreaterThan(1000)

    const list = await fetch(`${stack.base}/v1/outputs`, { headers: { authorization: `Bearer ${await key()}` } })
    const page = (await list.json()) as { outputs: { id: string; kind: string; text: string }[] }
    const entry = page.outputs.find((item) => item.id === id)
    expect(entry?.kind).toBe('design')
    expect(entry?.text).toContain('你好')
  })

  it('defaults to mp3', async () => {
    const res = await speak(stack, { input: '默认格式' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/mpeg')
    const body = Buffer.from(await res.arrayBuffer())
    expect(body.length).toBeGreaterThan(200)
  })

  it('streams sse when asked', async () => {
    const res = await speak(stack, { input: '流式', response_format: 'wav', stream_format: 'sse' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const text = await res.text()
    expect(text).toContain('speech.audio.delta')
    expect(text).toContain('speech.audio.done')
    const audio = text
      .split('\n')
      .filter((line) => line.startsWith('data:') && line.includes('"audio":'))
      .map((line) => JSON.parse(line.slice(5)) as { audio: string })
      .map((event) => Buffer.from(event.audio, 'base64'))
      .reduce((all, chunk) => Buffer.concat([all, chunk]), Buffer.alloc(0))
    expect(audio.toString('ascii', 0, 4)).toBe('RIFF')
  })

  it('applies speed', async () => {
    const normal = await speak(stack, { input: '速度速度速度', response_format: 'wav' })
    const fast = await speak(stack, { input: '速度速度速度', response_format: 'wav', speed: 2 })
    const a = (await normal.arrayBuffer()).byteLength
    const b = (await fast.arrayBuffer()).byteLength
    expect(b).toBeLessThan(a * 0.75)
    expect(b).toBeGreaterThan(1000)
  })

  it('clones from an m4a upload', async () => {
    const form = new FormData()
    form.set('text', '克隆出来的句子。')
    form.set('ref_audio', new Blob([new Uint8Array(await readFile(refM4a))]), 'phone.m4a')
    form.set('ref_text', '这是一段参考录音')
    form.set('response_format', 'wav')
    const res = await fetch(`${stack.base}/v1/audio/speech`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await key()}` },
      body: form,
    })
    expect(res.status).toBe(200)
    const id = res.headers.get('x-output-id')!
    const list = await fetch(`${stack.base}/v1/outputs`, { headers: { authorization: `Bearer ${await key()}` } })
    const page = (await list.json()) as { outputs: { id: string; kind: string }[] }
    expect(page.outputs.find((item) => item.id === id)?.kind).toBe('clone')
  })

  it('serializes concurrent requests instead of failing', async () => {
    const one = async () => {
      const res = await speak(stack, { input: '并发一句', response_format: 'wav' })
      await res.arrayBuffer()
      return res.status
    }
    const [a, b] = await Promise.all([one(), one()])
    expect(a).toBe(200)
    expect(b).toBe(200)
  })

  it('does not keep previewed clips', async () => {
    const before = (await (await fetch(`${stack.base}/v1/outputs`, { headers: { authorization: `Bearer ${await key()}` } })).json()) as {
      outputs: unknown[]
    }
    const res = await speak(stack, { input: '试听一句', response_format: 'wav', preview: true })
    expect(res.status).toBe(200)
    await res.arrayBuffer()
    const after = (await (await fetch(`${stack.base}/v1/outputs`, { headers: { authorization: `Bearer ${await key()}` } })).json()) as {
      outputs: unknown[]
    }
    expect(after.outputs.length).toBe(before.outputs.length)
  })

  it('accepts a multipart reference under the audio field', async () => {
    const form = new FormData()
    form.set('text', '表单字段短名。')
    form.set('audio', new Blob([new Uint8Array(await readFile(refM4a))]), 'phone.m4a')
    form.set('ref_text', '参考原文')
    form.set('response_format', 'wav')
    const res = await fetch(`${stack.base}/v1/audio/speech`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await key()}` },
      body: form,
    })
    expect(res.status).toBe(200)
    await res.arrayBuffer()
  })

  it('maps a bad uploaded reference to 400', async () => {
    const form = new FormData()
    form.set('text', '坏录音。')
    form.set('ref_audio', new Blob([new Uint8Array(Buffer.from('not audio'))]), 'bad.mp3')
    form.set('ref_text', '原文')
    form.set('response_format', 'wav')
    const res = await fetch(`${stack.base}/v1/audio/speech`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await key()}` },
      body: form,
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain('参考录音')
  })

  it('hides one key outputs from another', async () => {
    const created = await speak(stack, { input: '只有第一把钥匙', response_format: 'wav' })
    const id = created.headers.get('x-output-id')!
    await created.arrayBuffer()
    const other = { authorization: `Bearer ${KEY2}` }
    const list = (await (await fetch(`${stack.base}/v1/outputs`, { headers: other })).json()) as { outputs: { id: string }[] }
    expect(list.outputs.some((item) => item.id === id)).toBe(false)
    expect((await fetch(`${stack.base}/v1/outputs/${id}`, { headers: other })).status).toBe(404)
    expect((await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav`, { headers: other })).status).toBe(404)
    expect((await fetch(`${stack.base}/v1/outputs/${id}`, { method: 'DELETE', headers: other })).status).toBe(404)
  })

  it('validates input', async () => {
    expect((await speak(stack, { input: '' })).status).toBe(400)
    expect((await speak(stack, { input: 'x', voice: 'nope' })).status).toBe(404)
    expect((await speak(stack, { input: 'x', speed: 9 })).status).toBe(400)
    expect((await speak(stack, { input: 'x', response_format: 'midi' })).status).toBe(400)
  })
})

describe('range and delete', () => {
  it('serves ranges and deletes outputs', async () => {
    const res = await speak(stack, { input: '会被删掉', response_format: 'wav' })
    const id = res.headers.get('x-output-id')!
    await res.arrayBuffer()
    const ranged = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav`, {
      headers: { authorization: `Bearer ${await key()}`, range: 'bytes=0-99' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toMatch(/^bytes 0-99\//)
    expect((await ranged.arrayBuffer()).byteLength).toBe(100)

    const tail = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav`, {
      headers: { authorization: `Bearer ${await key()}`, range: 'bytes=-40' },
    })
    expect(tail.status).toBe(206)
    expect((await tail.arrayBuffer()).byteLength).toBe(40)

    const del = await fetch(`${stack.base}/v1/outputs/${id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${await key()}` },
    })
    expect(del.status).toBe(200)
    const gone = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav`, {
      headers: { authorization: `Bearer ${await key()}` },
    })
    expect(gone.status).toBe(404)
  })
})

async function key(): Promise<string> {
  return 'test-key-1234567890'
}
