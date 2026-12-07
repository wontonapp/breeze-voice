import { createHash, timingSafeEqual } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import type { FastifyReply, FastifyRequest } from 'fastify'

import type { Config } from './config.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** Fingerprint of the API key that passed auth; outputs are scoped to it. */
    owner?: string
  }
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

const same = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b))

/** Stable, non-secret subject id for a key. */
export const ownerOf = (key: string): string => digest(key).toString('hex').slice(0, 16)

export interface AuthDeps {
  config: Config
}

/**
 * Key from the headers clients send, or the query for media and websocket URLs
 * where a header is not possible.
 */
export function requestKey(req: FastifyRequest, allowQuery = true): string | null {
  const header = req.headers.authorization
  if (header?.startsWith('Bearer ')) return header.slice(7).trim()
  const apiKey = req.headers['x-api-key']
  if (typeof apiKey === 'string' && apiKey) return apiKey
  if (!allowQuery) return null
  const query = req.query as Record<string, unknown> | undefined
  const token = query?.token ?? query?.api_key
  if (typeof token === 'string' && token) return token
  return null
}

function takesQueryToken(url: string): boolean {
  return /^\/v1\/outputs\/[^/]+\/file(?:\?|$)/.test(url) || url.startsWith('/ws')
}

function matchedKey(config: Config, req: FastifyRequest): string | null {
  const key = requestKey(req, takesQueryToken(req.url))
  if (!key) return null
  return config.apiKeys.find((candidate) => same(candidate, key)) ?? null
}

export function requireApi(config: Config) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const key = matchedKey(config, req)
    if (key) {
      req.owner = ownerOf(key)
      return
    }
    reply.header('WWW-Authenticate', 'Bearer realm="breeze-voice"')
    await reply.code(401).send({
      error: {
        message: '需要 API key。在设置里填一次，或带 Authorization: Bearer <key>。',
        type: 'invalid_request_error',
        param: null,
        code: 'unauthorized',
      },
    })
  }
}

function cidrList(entries: string[]): BlockList {
  const list = new BlockList()
  for (const entry of entries) {
    const [address, prefix] = entry.split('/')
    if (!address) continue
    const version = isIP(address)
    if (!version) continue
    const family = version === 6 ? 'ipv6' : 'ipv4'
    if (prefix === undefined) list.addAddress(address, family)
    else {
      const size = Number(prefix)
      if (Number.isInteger(size)) list.addSubnet(address, size, family)
    }
  }
  return list
}

function remoteIp(req: FastifyRequest): string {
  return (req.socket.remoteAddress || '').replace(/^::ffff:/, '')
}

export function requireInternal(config: Config) {
  const allowed = cidrList(config.internalAllow)
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ip = remoteIp(req)
    const version = isIP(ip)
    if (!version || !allowed.check(ip, version === 6 ? 'ipv6' : 'ipv4')) {
      await reply.code(403).send({
        error: { message: '这个内部接口只对内网开放', type: 'invalid_request_error' },
      })
      return
    }
    const token = req.headers['x-internal-token']
    if (typeof token === 'string' && same(token, config.internalToken)) return
    await reply.code(401).send({ error: { message: '内部令牌不对', type: 'invalid_request_error' } })
  }
}
