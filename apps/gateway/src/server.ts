import { loadConfig } from './config.js'
import { Engine } from './engine.js'
import { SpeechQueue } from './queue.js'
import { OutputStore } from './outputs.js'
import type { GatewayContext } from './context.js'
import { buildApp } from './app.js'

const config = loadConfig()
const log = (line: string) => console.log(line)
const engine = new Engine(config, log)
const queue = new SpeechQueue(engine, config.maxQueue)
const store = new OutputStore(config.outputsDir, config.outputMaxBytes)
const ctx: GatewayContext = { config, engine, queue, store, log }

const app = await buildApp(ctx)

const close = async () => {
  log('shutting down')
  await app.close().catch(() => {})
  await engine.stop()
  process.exit(0)
}
process.on('SIGTERM', () => void close())
process.on('SIGINT', () => void close())

await app.listen({ host: config.host, port: config.port })
log(`breeze-voice ${config.version} on http://${config.host}:${config.port} (engine ${config.engineHost}:${config.enginePort}, ${config.gpuMode})`)

engine.start().catch((error: Error) => log(`[engine] 启动失败：${error.message}`))
if (config.gpuMode === 'resident') {
  engine.ensureReady().catch((error: Error) => log(`[engine] 预加载失败：${error.message}`))
}
