import { readFile, writeFile } from 'node:fs/promises'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fixture, KEY, KEY2, speak, startStack, type Stack } from './helpers.js'

let stack: Stack
const auth = () => ({ authorization: `Bearer ${KEY}` })

beforeAll(async () => {
  stack = await startStack()
})

afterAll(async () => {
  await stack.close()
})

async function make(text: string): Promise<string> {
  const res = await speak(stack, { input: text, response_format: 'wav' })
  const id = res.headers.get('x-output-id')!
  await res.arrayBuffer()
  return id
}

describe('outputs history', () => {
  it('pages with a cursor and searches text', async () => {
    const ids = [await make('苹果在桌上'), await make('香蕉在篮子里'), await make('苹果派很香')]
    const first = (await (
      await fetch(`${stack.base}/v1/outputs?limit=2`, { headers: auth() })
    ).json()) as { outputs: { id: string }[]; nextCursor: string | null }
    expect(first.outputs).toHaveLength(2)
    expect(first.nextCursor).toBeTruthy()

    const second = (await (
      await fetch(`${stack.base}/v1/outputs?limit=2&cursor=${first.nextCursor}`, { headers: auth() })
    ).json()) as { outputs: { id: string }[] }
    const seen = new Set([...first.outputs, ...second.outputs].map((item) => item.id))
    expect(seen.size).toBe(3)
    expect(ids.every((id) => seen.has(id))).toBe(true)

    const search = (await (await fetch(`${stack.base}/v1/outputs?q=苹果`, { headers: auth() })).json()) as {
      outputs: { text: string }[]
    }
    expect(search.outputs).toHaveLength(2)
    expect(search.outputs.every((item) => item.text.includes('苹果'))).toBe(true)
  })

  it('stars and filters by kind', async () => {
    const id = await make('类型测试')
    const starred = await fetch(`${stack.base}/v1/outputs/${id}`, {
      method: 'PATCH',
      headers: { ...auth(), 'content-type': 'application/json' },
      body: JSON.stringify({ starred: true }),
    })
    expect(starred.status).toBe(200)
    expect(((await starred.json()) as { starred: boolean }).starred).toBe(true)

    const designs = (await (await fetch(`${stack.base}/v1/outputs?kind=design`, { headers: auth() })).json()) as {
      outputs: { kind: string }[]
    }
    expect(designs.outputs.every((item) => item.kind === 'design')).toBe(true)
    const converted = (await (await fetch(`${stack.base}/v1/outputs?kind=converted`, { headers: auth() })).json()) as {
      outputs: unknown[]
    }
    expect(converted.outputs).toHaveLength(0)
  })

  it('keeps another key from starring an output', async () => {
    const id = await make('星标隔离')
    const denied = await fetch(`${stack.base}/v1/outputs/${id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${KEY2}`, 'content-type': 'application/json' },
      body: JSON.stringify({ starred: true }),
    })
    expect(denied.status).toBe(404)
    const detail = (await (await fetch(`${stack.base}/v1/outputs/${id}`, { headers: auth() })).json()) as { starred: boolean }
    expect(detail.starred).toBe(false)
  })

  it('hides records without an owner from every key', async () => {
    await writeFile(`${stack.dir}/outputs/orphan.wav`, 'not really wav')
    const other = await fetch(`${stack.base}/v1/outputs/orphan`, { headers: { authorization: `Bearer ${KEY2}` } })
    expect(other.status).toBe(404)
    const list = (await (await fetch(`${stack.base}/v1/outputs?limit=200`, { headers: auth() })).json()) as { outputs: { id: string }[] }
    expect(list.outputs.some((item) => item.id === 'orphan')).toBe(false)
  })

  it('caches an mp3 transcode and lists it', async () => {
    const id = await make('转码测试')
    const mp3 = await fetch(`${stack.base}/v1/outputs/${id}/file?format=mp3`, { headers: auth() })
    expect(mp3.status).toBe(200)
    expect(mp3.headers.get('content-type')).toBe('audio/mpeg')
    expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(200)
    const detail = (await (await fetch(`${stack.base}/v1/outputs/${id}`, { headers: auth() })).json()) as {
      formats: string[]
    }
    expect(detail.formats).toContain('mp3')
  })

  it('serves a speed variant without adding it to history', async () => {
    const id = await make('变速下载')
    const before = (await (await fetch(`${stack.base}/v1/outputs`, { headers: auth() })).json()) as { outputs: unknown[] }
    const res = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav&speed=1.5`, { headers: auth() })
    expect(res.status).toBe(200)
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000)
    await fetch(`${stack.base}/v1/outputs/${id}/file?format=mp3&speed=1.5`, { headers: auth() }).then((r) => r.arrayBuffer())
    const after = (await (await fetch(`${stack.base}/v1/outputs`, { headers: auth() })).json()) as { outputs: unknown[] }
    expect(after.outputs.length).toBe(before.outputs.length)
  })

  it('answers unsatisfiable ranges with 416', async () => {
    const id = await make('范围测试')
    for (const range of ['bytes=-0', 'bytes=999999-', 'bytes=0-']) {
      const res = await fetch(`${stack.base}/v1/outputs/${id}/file?format=wav`, {
        headers: { ...auth(), range },
      })
      expect(res.status).toBe(range === 'bytes=0-' ? 206 : 416)
      if (res.status === 416) expect(res.headers.get('content-range')).toMatch(/^bytes \*\//)
      await res.arrayBuffer()
    }
  })
})

describe('POST /v1/audio/convert', () => {
  it('converts an m4a source into a saved voice', async () => {
    const ref = fixture(stack.dir, 'wav')
    const source = fixture(stack.dir, 'm4a')
    const voiceForm = new FormData()
    voiceForm.set('audio', new Blob([new Uint8Array(await readFile(ref))]), 'ref.wav')
    voiceForm.set('name', 'conv-target')
    voiceForm.set('ref_text', '参考原文')
    await fetch(`${stack.base}/v1/voices`, { method: 'POST', headers: auth(), body: voiceForm })

    const form = new FormData()
    form.set('source', new Blob([new Uint8Array(await readFile(source))]), 'source.m4a')
    form.set('voice_id', 'conv-target')
    form.set('format', 'wav')
    const res = await fetch(`${stack.base}/v1/audio/convert`, { method: 'POST', headers: auth(), body: form })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
    const id = res.headers.get('x-output-id')!
    const detail = (await (await fetch(`${stack.base}/v1/outputs/${id}`, { headers: auth() })).json()) as {
      kind: string
    }
    expect(detail.kind).toBe('converted')
  })

  it('takes a target voice recording instead of a saved voice', async () => {
    const source = fixture(stack.dir, 'wav')
    const target = fixture(stack.dir, 'm4a')
    const form = new FormData()
    form.set('source', new Blob([new Uint8Array(await readFile(source))]), 'source.wav')
    form.set('ref_audio', new Blob([new Uint8Array(await readFile(target))]), 'target.m4a')
    form.set('ref_text', '目标声音的原文')
    form.set('format', 'mp3')
    const res = await fetch(`${stack.base}/v1/audio/convert`, { method: 'POST', headers: auth(), body: form })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/mpeg')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(200)
  })

  it('requires a source', async () => {
    const form = new FormData()
    form.set('voice_id', 'nope')
    const res = await fetch(`${stack.base}/v1/audio/convert`, { method: 'POST', headers: auth(), body: form })
    expect(res.status).toBe(400)
  })
})
