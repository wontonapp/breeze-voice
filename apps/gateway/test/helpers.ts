import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { FastifyInstance } from 'fastify'

import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { Engine } from '../src/engine.js'
import { SpeechQueue } from '../src/queue.js'
import { OutputStore } from '../src/outputs.js'
import type { GatewayContext } from '../src/context.js'

export const KEY = 'test-key-1234567890'
export const INTERNAL = 'test-internal-123456'
export const KEY2 = 'other-key-0987654321'

export interface Stack {
  app: FastifyInstance
  ctx: GatewayContext
  base: string
  ws: string
  dir: string
  close: () => Promise<void>
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

/** Starts a gateway against the fake engine on scratch ports and folders. */
export async function startStack(options: { gpuMode?: 'cooperative' | 'resident'; idleSec?: number; env?: Record<string, string> } = {}): Promise<Stack> {
  const dir = await mkdtemp(path.join(tmpdir(), 'breeze-test-'))
  const model = path.join(dir, 'model.gguf')
  await writeFile(model, 'fake')
  await mkdir(path.join(dir, 'voices'), { recursive: true })
  await mkdir(path.join(dir, 'outputs'), { recursive: true })
  await mkdir(path.join(dir, 'web'), { recursive: true })
  await writeFile(path.join(dir, 'web', 'index.html'), '<!doctype html><title>test</title>')

  const port = await freePort()
  const enginePort = await freePort()
  const wsPort = await freePort()
  const config = loadConfig({
    PORT: String(port),
    HOST: '127.0.0.1',
    ENGINE_HOST: '127.0.0.1',
    ENGINE_PORT: String(enginePort),
    ENGINE_WS_PORT: String(wsPort),
    ENGINE_BIN: process.execPath,
    ENGINE_ARGS: JSON.stringify([path.resolve(import.meta.dirname, '../../../fake-engine/server.js')]),
    MODEL_PATH: model,
    DATA_DIR: dir,
    VOICES_DIR: path.join(dir, 'voices'),
    OUTPUTS_DIR: path.join(dir, 'outputs'),
    PRESETS_DIR: path.join(dir, 'presets'),
    WEB_DIR: path.join(dir, 'web'),
    BREEZE_API_KEYS: `${KEY},${KEY2}`,
    BREEZE_INTERNAL_TOKEN: INTERNAL,
    GPU_MODE: options.gpuMode ?? 'cooperative',
    IDLE_RELEASE_SEC: String(options.idleSec ?? 300),
    QUEUE_WAIT_MS: '8000',
    OUTPUT_KEEP: '40',
    ...options.env,
  })

  const engine = new Engine(config, () => {})
  const ctx: GatewayContext = {
    config,
    engine,
    queue: new SpeechQueue(engine, config.maxQueue),
    store: new OutputStore(config.outputsDir, config.outputMaxBytes),
    log: () => {},
  }
  const app = await buildApp(ctx)
  await app.listen({ host: '127.0.0.1', port })

  return {
    app,
    ctx,
    base: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}/ws?token=${KEY}`,
    dir,
    close: async () => {
      await app.close().catch(() => {})
      await engine.stop(true)
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** Polls a condition until it returns a value; integration tests still need the real engine clock. */
export async function until<T>(fn: () => Promise<T | null | false>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) throw new Error('condition never became true')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export function auth(key = KEY): Record<string, string> {
  return { authorization: `Bearer ${key}`, 'content-type': 'application/json' }
}

export function speak(stack: Stack, body: Record<string, unknown>, init: RequestInit = {}): Promise<Response> {
  return fetch(`${stack.base}/v1/audio/speech`, {
    method: 'POST',
    headers: auth(),
    body: JSON.stringify(body),
    ...init,
  })
}

/** 3 seconds of 440 Hz, as wav or aac-in-m4a. */
export function fixture(dir: string, ext: 'wav' | 'm4a'): string {
  const file = path.join(dir, `fixture.${ext}`)
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-ac', '1', '-ar', '24000']
  if (ext === 'm4a') args.push('-c:a', 'aac', '-b:a', '96k')
  args.push(file)
  execFileSync('ffmpeg', args)
  return file
}
