import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fixture, KEY, startStack, type Stack } from './helpers.js'

let stack: Stack

beforeAll(async () => {
  stack = await startStack()
})

afterAll(async () => {
  await stack.close()
})

describe('voices', () => {
  it('lists the empty library', async () => {
    const res = await fetch(`${stack.base}/v1/voices`, { headers: { authorization: `Bearer ${KEY}` } })
    expect(res.status).toBe(200)
    expect((await res.json()) as { voices: unknown[] }).toEqual({ voices: [] })
  })

  it('creates from an m4a recording and reads it back', async () => {
    const file = fixture(stack.dir, 'm4a')
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(file))]), 'phone.m4a')
    form.set('name', 'my-voice')
    form.set('ref_text', '这是一段参考录音')
    form.set('description', '测试音色')
    const res = await fetch(`${stack.base}/v1/voices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
      body: form,
    })
    expect(res.status).toBe(201)
    const voice = (await res.json()) as { id: string; seconds: number; description: string }
    expect(voice.id).toBe('my-voice')
    expect(voice.seconds).toBeGreaterThan(2)
    expect(voice.description).toBe('测试音色')
  })

  it('accepts a WebM recording without container duration', async () => {
    const file = `${stack.dir}/live.webm`
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-ac', '1', '-ar', '24000', '-c:a', 'libopus', '-f', 'webm', '-live', '1', file,
    ])
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(file))]), 'recording.webm')
    form.set('name', 'webm-voice')
    form.set('ref_text', '这是一段浏览器录音')
    const res = await fetch(`${stack.base}/v1/voices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
      body: form,
    })
    expect(res.status).toBe(201)
    expect(((await res.json()) as { seconds: number }).seconds).toBeGreaterThan(2)
  })

  it('patches the description', async () => {
    const res = await fetch(`${stack.base}/v1/voices/my-voice`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ description: '改过的描述' }),
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { description: string }).description).toBe('改过的描述')
  })

  it('rejects a too short clip and a bad name', async () => {
    const file = `${stack.dir}/short.wav`
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.6',
      '-ac', '1', '-ar', '24000', file,
    ])
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(file))]), 'short.wav')
    form.set('name', 'short')
    form.set('ref_text', '短')
    const res = await fetch(`${stack.base}/v1/voices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
      body: form,
    })
    expect(res.status).toBe(400)

    const bad = new FormData()
    bad.set('audio', new Blob([new Uint8Array(await readFile(file))]), 'short.wav')
    bad.set('name', '坏名字')
    bad.set('ref_text', '短')
    expect(
      (await fetch(`${stack.base}/v1/voices`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: bad })).status,
    ).toBe(400)
  })

  it('rejects playlists and overlong recordings', async () => {
    const playlist = new FormData()
    playlist.set('audio', new Blob([new TextEncoder().encode('#EXTM3U\n#EXT-X-VERSION:3\n')]), 'list.m3u8')
    playlist.set('name', 'playlist')
    playlist.set('ref_text', '列表')
    expect(
      (await fetch(`${stack.base}/v1/voices`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: playlist })).status,
    ).toBe(400)

    const long = `${stack.dir}/long.wav`
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'anullsrc=r=24000:d=125',
      '-ac', '1', '-ar', '24000', long,
    ])
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(long))]), 'long.wav')
    form.set('name', 'too-long')
    form.set('ref_text', '太长')
    expect(
      (await fetch(`${stack.base}/v1/voices`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: form })).status,
    ).toBe(400)
  })

  it('keeps preset ids', async () => {
    const file = fixture(stack.dir, 'wav')
    const form = new FormData()
    form.set('audio', new Blob([new Uint8Array(await readFile(file))]), 'preset.wav')
    form.set('name', 'preset-test')
    form.set('ref_text', '预设')
    await fetch(`${stack.base}/v1/voices`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: form })
    const res = await fetch(`${stack.base}/v1/voices/preset-test`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${KEY}` },
    })
    expect(res.status).toBe(400)
  })

  it('lists saved voices and deletes by id', async () => {
    const list = await fetch(`${stack.base}/v1/voices`, { headers: { authorization: `Bearer ${KEY}` } })
    const body = (await list.json()) as { voices: { id: string }[] }
    expect(body.voices.some((voice) => voice.id === 'my-voice')).toBe(true)
    const del = await fetch(`${stack.base}/v1/voices/my-voice`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${KEY}` },
    })
    expect(del.status).toBe(200)
    expect(
      (await fetch(`${stack.base}/v1/voices/my-voice`, { method: 'DELETE', headers: { authorization: `Bearer ${KEY}` } })).status,
    ).toBe(404)
  })
})
