import type { Output, OutputPage, SpeechFormat, SpeechRequest, Voice, VoicePatch } from '@breeze/shared'

let apiKey: string | null = null

export function setApiKey(key: string | null): void {
  apiKey = key
}

export function currentApiKey(): string | null {
  return apiKey
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (apiKey) headers.set('Authorization', `Bearer ${apiKey}`)
  const res = await fetch(path, { ...init, headers })
  if (res.status === 401) window.dispatchEvent(new Event('breeze:unauthorized'))
  if (!res.ok) throw new ApiError(res.status, await readError(res))
  return res
}

async function readError(res: Response): Promise<string> {
  const type = res.headers.get('content-type') || ''
  if (type.includes('json')) {
    try {
      const body = (await res.json()) as { error?: { message?: string } | string }
      const message = typeof body.error === 'string' ? body.error : body.error?.message
      if (message) return message
    } catch {
      /* fall through */
    }
  }
  const text = await res.text().catch(() => '')
  return text.slice(0, 200) || `请求失败（${res.status}）`
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init)
  return (await res.json()) as T
}

export async function health(): Promise<{
  status: string
  engine: string
  loaded: boolean
  busy: boolean
  idleSeconds: number
}> {
  const res = await fetch('/health')
  if (!res.ok) throw new ApiError(res.status, '服务不在线')
  return (await res.json()) as { status: string; engine: string; loaded: boolean; busy: boolean; idleSeconds: number }
}

export async function listVoices(): Promise<Voice[]> {
  const body = await apiJson<{ voices: Voice[] }>('/v1/voices')
  return body.voices
}

export async function createVoice(blob: Blob, filename: string, name: string, refText: string, description: string): Promise<Voice> {
  const form = new FormData()
  form.set('audio', blob, filename)
  form.set('name', name)
  form.set('ref_text', refText)
  if (description) form.set('description', description)
  const res = await apiFetch('/v1/voices', { method: 'POST', body: form })
  return (await res.json()) as Voice
}

export async function patchVoice(id: string, patch: VoicePatch): Promise<Voice> {
  const res = await apiFetch(`/v1/voices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return (await res.json()) as Voice
}

export async function deleteVoice(id: string): Promise<void> {
  await apiFetch(`/v1/voices/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function speak(request: SpeechRequest): Promise<{ blob: Blob; outputId: string | null }> {
  const res = await apiFetch('/v1/audio/speech', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      input: request.input,
      voice: request.voice,
      instructions: request.instructions,
      response_format: request.responseFormat ?? 'wav',
      speed: request.speed ?? 1,
      cfg_scale: request.cfgScale,
      seed: request.seed,
      preview: request.preview,
    }),
  })
  return { blob: await res.blob(), outputId: res.headers.get('x-output-id') }
}

export async function convert(form: FormData): Promise<{ blob: Blob; outputId: string | null }> {
  const res = await apiFetch('/v1/audio/convert', { method: 'POST', body: form })
  return { blob: await res.blob(), outputId: res.headers.get('x-output-id') }
}

export async function listOutputs(query: { q?: string; kind?: string; cursor?: string }): Promise<OutputPage> {
  const params = new URLSearchParams()
  if (query.q) params.set('q', query.q)
  if (query.kind && query.kind !== 'all') params.set('kind', query.kind)
  if (query.cursor) params.set('cursor', query.cursor)
  return apiJson<OutputPage>(`/v1/outputs?${params.toString()}`)
}

export async function deleteOutput(id: string): Promise<void> {
  await apiFetch(`/v1/outputs/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function starOutput(id: string, starred: boolean): Promise<Output> {
  const res = await apiFetch(`/v1/outputs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ starred }),
  })
  return (await res.json()) as Output
}

export function fileUrl(id: string, format: SpeechFormat = 'wav', download = false, withToken = true): string {
  const params = new URLSearchParams({ format })
  if (download) params.set('download', '1')
  if (withToken && apiKey) params.set('token', apiKey)
  return `/v1/outputs/${encodeURIComponent(id)}/file?${params.toString()}`
}

export async function downloadOutput(id: string, format: SpeechFormat, name: string): Promise<void> {
  const res = await apiFetch(fileUrl(id, format, false, false))
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = `${name}.${format}`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(href), 4000)
}

export function wsUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const token = apiKey ? `?token=${encodeURIComponent(apiKey)}` : ''
  return `${protocol}//${location.host}/ws${token}`
}
