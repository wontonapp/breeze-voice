import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import type { EngineHealth } from '@breeze/shared'

import type { Config } from './config.js'

export interface EngineStatus {
  up: boolean
  loaded: boolean
  busy: boolean
  idleSeconds: number
  progress: number | null
  etaSeconds: number | null
  queueHint: number
}

export interface YieldResult {
  released: boolean
  waitedMs: number
  forced: boolean
}

const HEALTH_TIMEOUT_MS = 800
const LOAD_TIMEOUT_MS = 180_000
const START_TIMEOUT_MS = 240_000

/**
 * Owns the Breeze process. The engine always runs; the model inside it is put
 * on and off the GPU. Cooperative mode starts it lazy and lets the engine's
 * own idle timer unload, resident mode keeps the weights loaded.
 */
export class Engine {
  #child: ChildProcess | null = null
  #starting: Promise<void> | null = null
  #stopping = false
  #yielding = false
  #restartAttempts = 0
  #restartAt = 0
  #lastHealth: EngineHealth | null = null
  #lastHealthAt = 0
  #aborts = new Set<AbortController>()
  #wsSockets = new Set<{ send: (data: string) => void }>()
  #log: (line: string) => void

  constructor(private readonly config: Config, log: (line: string) => void) {
    this.#log = log
  }

  get pid(): number | null {
    return this.#child?.pid ?? null
  }

  get baseUrl(): string {
    return `http://${this.config.engineHost}:${this.config.enginePort}`
  }

  get jobMaxMs(): number {
    return this.config.jobMaxMs
  }

  get wsUrl(): string {
    return `ws://${this.config.engineHost}:${this.config.engineWsPort}`
  }

  get yielding(): boolean {
    return this.#yielding
  }

  args(): string[] {
    const c = this.config
    const args = [
      ...c.engineArgs,
      c.modelPath,
      '--host', c.engineHost,
      '--port', String(c.enginePort),
      '--ws-port', String(c.engineWsPort),
      '--voices-dir', c.voicesDir,
      '--outputs-dir', c.outputsDir,
      '--keep-outputs', String(c.outputKeep),
      '--max-output-bytes', String(c.outputMaxBytes),
      '--parallel', String(c.engineParallel),
    ]
    if (c.engineCpu) args.push('--cpu')
    if (c.gpuMode === 'cooperative') args.push('--lazy', '--idle-unload', String(c.idleReleaseSec))
    return args
  }

  async start(): Promise<void> {
    if (this.#child) return
    if (this.#starting) return this.#starting
    this.#stopping = false
    // claimed before the first await, so two callers cannot spawn two engines
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    this.#starting = promise.finally(() => {
      this.#starting = null
    })
    try {
      if (await this.probeHealth()) {
        resolve()
        return this.#starting
      }
      accessSync(this.config.modelPath, constants.R_OK)
      mkdirSync(this.config.voicesDir, { recursive: true })
      mkdirSync(this.config.outputsDir, { recursive: true })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return this.#starting
    }
    const child = spawn(this.config.engineBin, this.args(), {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    })
    this.#child = child
    const started = Date.now()
    let ready = false

    const pump = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n')) {
        const text = line.trimEnd()
        if (text) this.#log(`[engine] ${text}`)
      }
    }
    child.stdout?.on('data', pump)
    child.stderr?.on('data', pump)

    child.on('error', (error) => {
      this.#child = null
      if (!ready) reject(new Error(`breeze-server 启动失败：${error.message}`))
    })

    child.on('exit', (code, signal) => {
      this.#child = null
      this.#lastHealth = null
      const expected = this.#stopping
      this.#log(`[engine] 退出 code=${code ?? 'null'} signal=${signal ?? 'null'}${expected ? '（预期）' : ''}`)
      if (!ready) {
        reject(new Error(`breeze-server 启动时退出（code ${code ?? signal}），看日志里的第一行错误`))
      } else if (!expected) {
        this.#scheduleRestart()
      }
    })

    const poll = async (): Promise<void> => {
      while (this.#child) {
        const health = await this.health()
        if (health) {
          ready = true
          this.#restartAttempts = 0
          resolve()
          return
        }
        if (Date.now() - started > START_TIMEOUT_MS) {
          reject(new Error('breeze-server 四分钟内没有通过健康检查'))
          return
        }
        await sleep(500)
      }
    }
    void poll()
    return this.#starting
  }

  #scheduleRestart(): void {
    if (this.#stopping || this.#yielding || Date.now() < this.#restartAt) return
    if (this.#restartAttempts >= 6) {
      this.#log('[engine] 连续重启失败，等下一个请求再试')
      return
    }
    this.#restartAttempts += 1
    const delay = Math.min(15_000, 1000 * 2 ** this.#restartAttempts)
    this.#restartAt = Date.now() + delay
    this.#log(`[engine] ${delay} 毫秒后重启`)
    setTimeout(() => {
      if (this.#stopping || this.#child) return
      this.start().catch((error: Error) => this.#log(`[engine] 重启失败：${error.message}`))
    }, delay).unref()
  }

  async stop(force = false): Promise<void> {
    this.#stopping = true
    const child = this.#child
    if (!child) return
    if (force) child.kill('SIGKILL')
    else child.kill('SIGTERM')
    for (let i = 0; i < 100 && this.#child; i++) await sleep(100)
    if (this.#child) child.kill('SIGKILL')
    this.#child = null
  }

  async health(force = false): Promise<EngineHealth | null> {
    if (!force && Date.now() - this.#lastHealthAt < 500 && this.#lastHealth) return this.#lastHealth
    try {
      const res = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })
      if (!res.ok) return null
      const health = (await res.json()) as EngineHealth
      this.#lastHealth = health
      this.#lastHealthAt = Date.now()
      return health
    } catch {
      this.#lastHealth = null
      return null
    }
  }

  async probeHealth(): Promise<EngineHealth | null> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })
      if (!res.ok) return null
      const health = (await res.json()) as EngineHealth
      this.#lastHealth = health
      this.#lastHealthAt = Date.now()
      return health
    } catch {
      return null
    }
  }

  async status(): Promise<EngineStatus> {
    const health = await this.health()
    return {
      up: health !== null,
      loaded: health?.loaded ?? false,
      busy: health?.busy ?? false,
      idleSeconds: health?.idle_seconds ?? 0,
      progress: health?.progress ?? null,
      etaSeconds: health?.eta_seconds ?? null,
      queueHint: 0,
    }
  }

  /** Brings the process and the weights up. Safe to call concurrently. */
  async ensureReady(): Promise<void> {
    while (this.#yielding) await sleep(100)
    await this.start()
    const upBy = Date.now() + START_TIMEOUT_MS
    let health = await this.health()
    while (!health) {
      if (!this.#child) throw new Error('语音引擎没有响应')
      if (Date.now() > upBy) throw new Error('语音引擎启动超时')
      await sleep(200)
      health = await this.health()
    }
    if (health.loaded) return

    const res = await fetch(`${this.baseUrl}/v1/load`, {
      method: 'POST',
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    })
    if (!res.ok && res.status !== 200) {
      const body = await res.text().catch(() => '')
      throw new Error(`模型加载失败（${res.status}）${body ? `：${body.slice(0, 200)}` : ''}`)
    }
    const deadline = Date.now() + LOAD_TIMEOUT_MS
    while (Date.now() < deadline) {
      const state = await this.health(true)
      if (state?.loaded) {
        this.#lastHealth = state
        return
      }
      if (!state) throw new Error('加载模型时引擎断开了')
      await sleep(250)
    }
    throw new Error('模型加载超时')
  }

  abortAll(): void {
    for (const controller of this.#aborts) {
      try {
        controller.abort()
      } catch {
        // a listener may throw while closing its stream; the rest still abort
      }
    }
    this.#aborts.clear()
    for (const socket of this.#wsSockets) {
      try {
        socket.send(JSON.stringify({ type: 'cancel' }))
      } catch {
        /* 已经断开的连接不用管 */
      }
    }
  }

  trackAbort(controller: AbortController): () => void {
    this.#aborts.add(controller)
    return () => this.#aborts.delete(controller)
  }

  trackSocket(socket: { send: (data: string) => void }): () => void {
    this.#wsSockets.add(socket)
    return () => this.#wsSockets.delete(socket)
  }

  /** POST /v1/unload once. True when the model is off the GPU afterwards. */
  async unload(timeoutMs = 30_000): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/v1/unload`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.ok) {
        // the cached health still says loaded; the next probe would otherwise briefly undo this
        if (this.#lastHealth) this.#lastHealth = { ...this.#lastHealth, loaded: false, busy: false }
        return true
      }
    } catch {
      return false
    }
    return false
  }

  /**
   * Gives the GPU back within the grace window: stops the current work, asks
   * the engine to unload, and restarts the process if it will not comply.
   */
  async yieldGpu(): Promise<YieldResult> {
    const started = Date.now()
    this.#yielding = true
    try {
      this.abortAll()
      // No child and no loaded listener: nothing can be holding the card, don't wait out the grace.
      if (!this.#child) {
        const first = await this.probeHealth()
        if (!first || !first.loaded) return { released: true, waitedMs: Date.now() - started, forced: false }
      }
      const deadline = started + this.config.yieldGraceSec * 1000
      while (Date.now() < deadline) {
        const health = await this.probeHealth()
        if (!health) {
          if (!this.#child) return { released: true, waitedMs: Date.now() - started, forced: true }
        } else {
          if (!health.loaded) {
            return { released: true, waitedMs: Date.now() - started, forced: false }
          }
          if (!health.busy && (await this.unload(2_000))) {
            const confirmed = await this.probeHealth()
            if ((confirmed && !confirmed.loaded) || (!confirmed && !this.#child)) {
              return { released: true, waitedMs: Date.now() - started, forced: false }
            }
          }
        }
        await sleep(200)
      }

      await this.unload(2_000)
      let confirmed = await this.probeHealth()
      if ((confirmed && !confirmed.loaded) || (!confirmed && !this.#child)) {
        return { released: true, waitedMs: Date.now() - started, forced: !confirmed }
      }
      if (this.#child) {
        this.#log('[engine] 退让超时，结束进程释放显存')
        await this.stop(true)
        confirmed = await this.probeHealth()
        if (!this.#child && (!confirmed || !confirmed.loaded)) {
          return { released: true, waitedMs: Date.now() - started, forced: true }
        }
      }
      this.#log('[engine] 退让后仍无法确认显存已释放')
      return { released: false, waitedMs: Date.now() - started, forced: false }
    } finally {
      this.#yielding = false
    }
  }
}