import { EngineBusyError } from './queue.js'
import { UpstreamError } from './api-errors.js'
import type { Engine } from './engine.js'

export interface EngineCall {
  path: string
  init?: RequestInit
  signal?: AbortSignal
  timeoutMs?: number
}

/** Calls the engine. 409 becomes EngineBusyError so the queue can retry it. */
export async function engineFetch(engine: Engine, call: EngineCall): Promise<Response> {
  const timeout = AbortSignal.timeout(call.timeoutMs ?? 600_000)
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout
  const res = await fetch(`${engine.baseUrl}${call.path}`, { ...call.init, signal })
  if (res.status === 409) {
    await res.body?.cancel()
    throw new EngineBusyError()
  }
  return res
}

export async function engineJson<T>(engine: Engine, call: EngineCall): Promise<T> {
  const res = await engineFetch(engine, call)
  if (!res.ok) throw new UpstreamError(res.status, await res.text())
  return (await res.json()) as T
}

export async function engineBody(engine: Engine, call: EngineCall): Promise<string> {
  const res = await engineFetch(engine, call)
  const text = await res.text()
  if (!res.ok) throw new UpstreamError(res.status, text)
  return text
}
