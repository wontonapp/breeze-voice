import type { FastifyReply } from 'fastify'

import type { ApiErrorBody } from '@breeze/shared'

export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(body || `引擎返回 ${status}`)
  }
}

export function apiError(message: string, type = 'invalid_request_error', code: string | null = null): ApiErrorBody {
  return { error: { message, type, param: null, code } }
}

export function sendError(reply: FastifyReply, status: number, message: string, type?: string, code?: string | null) {
  return reply.code(status).send(apiError(message, type, code))
}

/** Engine JSON bodies are already OpenAI shaped; forward them, else wrap the text. */
export function sendUpstream(reply: FastifyReply, error: UpstreamError) {
  const type = error.status >= 500 ? 'server_error' : error.status === 404 ? 'invalid_request_error' : 'invalid_request_error'
  if (error.body.trimStart().startsWith('{')) {
    try {
      const parsed = JSON.parse(error.body) as { error?: { message?: string; type?: string } }
      if (parsed.error?.message) {
        return reply.code(error.status).send(apiError(parsed.error.message, parsed.error.type || type))
      }
    } catch {
      /* 不是合法 JSON，走下面的包装 */
    }
  }
  return sendError(reply, error.status, error.body.slice(0, 500) || `引擎返回 ${error.status}`, type)
}
