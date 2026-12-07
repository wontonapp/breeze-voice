import { isIP } from 'node:net'
import path from 'node:path'

export type GpuMode = 'resident' | 'cooperative'

export interface Config {
  host: string
  port: number
  publicUrl: string | null
  webDir: string | null
  dataDir: string
  voicesDir: string
  outputsDir: string
  modelPath: string
  presetsDir: string
  engineBin: string
  engineArgs: string[]
  engineHost: string
  enginePort: number
  engineWsPort: number
  engineCpu: boolean
  gpuMode: GpuMode
  idleReleaseSec: number
  yieldGraceSec: number
  apiKeys: string[]
  internalToken: string
  internalAllow: string[]
  jobMaxMs: number
  maxQueue: number
  queueWaitMs: number
  uploadMaxBytes: number
  outputKeep: number
  outputMaxBytes: number
  engineParallel: number
  version: string
}

class ConfigError extends Error {}

function parseArgs(raw: string | undefined): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) throw new Error()
    return parsed as string[]
  } catch {
    throw new ConfigError('ENGINE_ARGS 必须是字符串数组的 JSON')
  }
}

const int = (env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number => {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} 必须是 ${min} 到 ${max} 之间的整数，收到 ${JSON.stringify(raw)}`)
  }
  return value
}

const bool = (env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean => {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  if (['1', 'true', 'yes', 'on'].includes(raw.toLowerCase())) return true
  if (['0', 'false', 'no', 'off'].includes(raw.toLowerCase())) return false
  throw new ConfigError(`${name} 必须是 true 或 false，收到 ${JSON.stringify(raw)}`)
}

const required = (env: NodeJS.ProcessEnv, name: string): string => {
  const raw = env[name]?.trim()
  if (!raw) throw new ConfigError(`缺少 ${name}`)
  return raw
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR || 'data')
  const gpuMode = (env.GPU_MODE || 'cooperative').toLowerCase()
  if (gpuMode !== 'resident' && gpuMode !== 'cooperative') {
    throw new ConfigError('GPU_MODE 只能是 resident 或 cooperative')
  }

  const apiKeys = required(env, 'BREEZE_API_KEYS')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean)
  if (apiKeys.length === 0) throw new ConfigError('BREEZE_API_KEYS 至少要有一把 key')
  const short = apiKeys.find((key) => key.length < 12)
  if (short) throw new ConfigError('API key 至少 12 个字符')
  if (apiKeys.some((key) => key.toLowerCase().startsWith('change-me'))) {
    throw new ConfigError('BREEZE_API_KEYS 还是示例值，换一把再启动')
  }

  const internalAllow = (env.INTERNAL_ALLOW || '127.0.0.1/8,::1/128')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (internalAllow.length === 0) throw new ConfigError('INTERNAL_ALLOW 至少留一条')
  for (const entry of internalAllow) {
    const parts = entry.split('/')
    if (parts.length > 2) throw new ConfigError(`INTERNAL_ALLOW 里的地址不合法：${entry}`)
    const [address, prefix] = parts
    const version = address ? isIP(address) : 0
    if (!version) throw new ConfigError(`INTERNAL_ALLOW 里的地址不合法：${entry}`)
    if (prefix !== undefined) {
      const limit = version === 6 ? 128 : 32
      if (!/^\d+$/.test(prefix) || Number(prefix) > limit) {
        throw new ConfigError(`INTERNAL_ALLOW 里的掩码不合法：${entry}`)
      }
    }
  }

  const enginePort = int(env, 'ENGINE_PORT', 3750, 1, 65535)
  const engineWsPort = int(env, 'ENGINE_WS_PORT', enginePort + 1, 1, 65535)
  if (engineWsPort === enginePort) throw new ConfigError('ENGINE_WS_PORT 不能和 ENGINE_PORT 相同')

  const config: Config = {
    host: env.HOST || '0.0.0.0',
    port: int(env, 'PORT', 3740, 1, 65535),
    publicUrl: env.PUBLIC_URL?.replace(/\/+$/, '') || null,
    webDir: env.WEB_DIR === '' ? null : path.resolve(env.WEB_DIR || 'apps/web/dist'),
    dataDir,
    voicesDir: path.resolve(env.VOICES_DIR || path.join(dataDir, 'voices')),
    outputsDir: path.resolve(env.OUTPUTS_DIR || path.join(dataDir, 'outputs')),
    modelPath: path.resolve(required(env, 'MODEL_PATH')),
    presetsDir: path.resolve(env.PRESETS_DIR || 'presets'),
    engineBin: env.ENGINE_BIN || 'breeze-server',
    engineArgs: parseArgs(env.ENGINE_ARGS),
    engineHost: env.ENGINE_HOST || '127.0.0.1',
    enginePort,
    engineWsPort,
    engineCpu: bool(env, 'ENGINE_CPU', false),
    gpuMode,
    idleReleaseSec: int(env, 'IDLE_RELEASE_SEC', 300, 30, 86400),
    yieldGraceSec: int(env, 'YIELD_GRACE_SEC', 10, 2, 30),
    apiKeys,
    internalToken: required(env, 'BREEZE_INTERNAL_TOKEN'),
    internalAllow,
    jobMaxMs: int(env, 'JOB_MAX_MS', 600_000, 10_000, 3600_000),
    maxQueue: int(env, 'MAX_QUEUE', 24, 1, 500),
    queueWaitMs: int(env, 'QUEUE_WAIT_MS', 120_000, 1_000, 900_000),
    uploadMaxBytes: int(env, 'UPLOAD_MAX_BYTES', 25 * 1024 * 1024, 1024, 200 * 1024 * 1024),
    outputKeep: int(env, 'OUTPUT_KEEP', 200, 1, 10_000),
    outputMaxBytes: int(env, 'OUTPUT_MAX_BYTES', 2 * 1024 * 1024 * 1024, 1024 * 1024, 1024 ** 4),
    engineParallel: int(env, 'ENGINE_PARALLEL', 1, 1, 8),
    version: env.BREEZE_VERSION || '0.1.0',
  }
  if (config.internalToken.length < 12) throw new ConfigError('BREEZE_INTERNAL_TOKEN 至少 12 个字符')
  if (config.internalToken.toLowerCase().startsWith('change-me')) throw new ConfigError('BREEZE_INTERNAL_TOKEN 还是示例值，换一串再启动')
  if (config.enginePort === config.port) throw new ConfigError('ENGINE_PORT 不能和 PORT 相同')
  return config
}

export { ConfigError }
