import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { beforeAll, describe, expect, it } from 'vitest'

import { loadConfig } from '../src/config.js'

let model = ''

beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'breeze-config-'))
  model = path.join(dir, 'model.gguf')
  await writeFile(model, 'x')
})

const base = () => ({
  MODEL_PATH: model,
  BREEZE_API_KEYS: 'a-real-key-1234567890',
  BREEZE_INTERNAL_TOKEN: 'a-real-internal-123456',
})

describe('config', () => {
  it('refuses missing and placeholder keys', () => {
    expect(() => loadConfig({ ...base(), BREEZE_API_KEYS: '' })).toThrow()
    expect(() => loadConfig({ ...base(), BREEZE_API_KEYS: 'change-me-please-1' })).toThrow(/示例值/)
    expect(() => loadConfig({ ...base(), BREEZE_INTERNAL_TOKEN: 'change-me-internal-1' })).toThrow(/示例值/)
  })

  it('defaults internal access to loopback', () => {
    expect(loadConfig(base()).internalAllow).toEqual(['127.0.0.1/8', '::1/128'])
  })

  it('rejects malformed internal networks', () => {
    expect(() => loadConfig({ ...base(), INTERNAL_ALLOW: '127.0.0.1/99' })).toThrow(/掩码/)
    expect(() => loadConfig({ ...base(), INTERNAL_ALLOW: 'not-an-ip' })).toThrow(/地址/)
    expect(() => loadConfig({ ...base(), INTERNAL_ALLOW: '127.0.0.1/8/16' })).toThrow(/地址/)
  })
})
