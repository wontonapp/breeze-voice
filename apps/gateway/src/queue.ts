import { setTimeout as sleep } from 'node:timers/promises'

import type { Engine } from './engine.js'

declare module 'fastify' {
  interface FastifyRequest {
    releaseHold?: () => void
  }
}

export class QueueFullError extends Error {
  constructor() {
    super('请求太多，队列满了')
  }
}

export class QueueTimeoutError extends Error {
  constructor() {
    super('排队等太久，还没有轮到')
  }
}

interface Waiter {
  start: () => void
  reject: (error: Error) => void
  signal?: AbortSignal
  deadline: number
  timer: NodeJS.Timeout
}

/**
 * One U2Net-free serial gate: only one speech request runs at a time, the rest
 * wait in order. The engine can still be busy with a WebSocket session, so a
 * 409 retries instead of failing the request.
 */
export class SpeechQueue {
  #waiters: Waiter[] = []
  #active = false
  #holds = 0

  constructor(
    private readonly engine: Engine,
    private readonly maxQueue: number,
  ) {}

  get length(): number {
    return this.#waiters.length
  }

  get active(): boolean {
    return this.#active || this.#holds > 0
  }

  get holds(): number {
    return this.#holds
  }

  /** Keeps the gate closed while a streamed response is still being read. */
  hold(): () => void {
    this.#holds += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.#holds -= 1
      void this.#pump()
    }
  }

  /** Tracks an external controller until the response stream is really done. */
  track(controller: AbortController): () => void {
    return this.engine.trackAbort(controller)
  }

  /** Adds a job, resolves with its result. Aborting the signal drops it from the queue. */
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts: { signal?: AbortSignal; waitMs: number }): Promise<T> {
    if (this.#waiters.length >= this.maxQueue) return Promise.reject(new QueueFullError())
    const { promise, resolve, reject } = Promise.withResolvers<T>()
    const controller = new AbortController()
    const timer = setTimeout(() => {
      this.#remove(waiter)
      reject(new QueueTimeoutError())
    }, opts.waitMs)
    timer.unref()

    const waiter: Waiter = {
      deadline: Date.now() + opts.waitMs,
      signal: opts.signal,
      timer,
      reject,
      start: () => {
        void this.#execute(fn, controller, waiter.signal).then(resolve, reject)
      },
    }
    const abort = () => {
      controller.abort()
      this.#remove(waiter)
      reject(new DOMException('客户端断开', 'AbortError'))
      void this.#pump()
    }
    if (opts.signal?.aborted) {
      clearTimeout(timer)
      reject(new DOMException('客户端断开', 'AbortError'))
      return Promise.reject(new DOMException('客户端断开', 'AbortError'))
    }
    opts.signal?.addEventListener('abort', abort, { once: true })
    this.#waiters.push(waiter)
    void this.#pump()
    return promise.finally(() => opts.signal?.removeEventListener('abort', abort))
  }

  #remove(waiter: Waiter): void {
    const at = this.#waiters.indexOf(waiter)
    if (at >= 0) this.#waiters.splice(at, 1)
    clearTimeout(waiter.timer)
  }

  async #pump(): Promise<void> {
    if (this.#active || this.#holds > 0) return
    const waiter = this.#waiters.shift()
    if (!waiter) return
    clearTimeout(waiter.timer)
    if (waiter.signal?.aborted) {
      waiter.reject(new DOMException('客户端断开', 'AbortError'))
      void this.#pump()
      return
    }
    this.#active = true
    waiter.start()
  }

  async #execute<T>(fn: (signal: AbortSignal) => Promise<T>, controller: AbortController, external?: AbortSignal): Promise<T> {
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal
    try {
      const deadline = Date.now() + this.engine.jobMaxMs
      for (;;) {
        if (signal.aborted) throw new DOMException('客户端断开', 'AbortError')
        if (Date.now() > deadline) throw new QueueTimeoutError()
        await this.engine.ensureReady()
        const health = await this.engine.health(true)
        if (!health) throw new Error('语音引擎没有响应')
        if (!health.busy) break
        await sleep(200)
      }
      for (let attempt = 0; ; attempt++) {
        try {
          return await fn(signal)
        } catch (error) {
          if (isBusy(error) && attempt < 300 && !signal.aborted) {
            await sleep(200)
            continue
          }
          throw error
        }
      }
    } finally {
      this.#active = false
      void this.#pump()
    }
  }
}

export class EngineBusyError extends Error {
  constructor() {
    super('语音引擎在忙')
  }
}

function isBusy(error: unknown): boolean {
  return error instanceof EngineBusyError
}
