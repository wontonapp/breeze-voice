import type { Config } from './config.js'
import type { Engine } from './engine.js'
import type { SpeechQueue } from './queue.js'
import type { OutputStore } from './outputs.js'

export interface GatewayContext {
  config: Config
  engine: Engine
  queue: SpeechQueue
  store: OutputStore
  log: (line: string) => void
}
