// A deterministic stand-in for breeze-server. Same routes, same websocket
// messages, sine waves instead of a model. Only for tests and previews.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { WebSocketServer } from 'ws'

const argv = process.argv.slice(2)
const arg = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}
const port = Number(arg('--port') || process.env.FAKE_PORT || 3750)
const wsPort = Number(arg('--ws-port') || process.env.FAKE_WS_PORT || port + 1)
const idleUnload = Number(arg('--idle-unload') || 0)
const sampleRate = 24_000
const speechDelay = Number(process.env.FAKE_SPEECH_DELAY_MS || 120)
const failSpeech = process.env.FAKE_FAIL === '1'
const outputsDir = path.resolve(arg('--outputs-dir') || process.env.FAKE_OUTPUTS || 'data/outputs')
const voicesDir = path.resolve(arg('--voices-dir') || process.env.FAKE_VOICES || 'data/voices')

mkdirSync(outputsDir, { recursive: true })
mkdirSync(voicesDir, { recursive: true })

let loaded = true
let busy = false
let lastUse = Date.now()
const voices = new Map()
for (const name of readdirSync(voicesDir).filter((n) => n.endsWith('.breeze'))) {
  const id = name.slice(0, -7)
  try {
    const meta = JSON.parse(readFileSync(path.join(voicesDir, name), 'utf8'))
    voices.set(meta.id ?? id, meta)
  } catch {
    // real .breeze files are binary codes; keep the names and the public descriptions
    const described = {
      'preset-warm-woman': '温柔的女声，慢一点的日常',
      'preset-clear-man': '沉稳的男声，适合说明和播报',
      'preset-young-girl': '轻快的少女，带点笑',
      'preset-anchor': '清楚的播报女声',
      'preset-storyteller': '讲故事的低沉男声',
    }
    voices.set(id, { id, frames: 100, seconds: 8, saved: true, ref_text: '', description: described[id] ?? '' })
  }
}

const app = Fastify({ logger: false, bodyLimit: 30 * 1024 * 1024 })
await app.register(multipart, { limits: { fileSize: 30 * 1024 * 1024 } })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function tonePcm(text, seed = 42) {
  const seconds = Math.min(0.3 + text.length * 0.025, 2.5)
  const frames = Math.round(seconds * sampleRate)
  const pcm = Buffer.alloc(frames * 2)
  const freq = 330 + (seed % 300)
  for (let i = 0; i < frames; i++) {
    const value = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.2 * 32767
    pcm.writeInt16LE(Math.round(value), i * 2)
  }
  return pcm
}

function wav(pcm) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function runFfmpeg(args, pcm) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const out = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg ${code}`))))
    child.stdin.end(pcm)
  })
}

async function encode(pcm, format) {
  if (format === 'pcm') return { body: pcm, type: 'audio/pcm' }
  if (format === 'wav' || !format) return { body: wav(pcm), type: 'audio/wav' }
  const codec = { mp3: ['libmp3lame', 'audio/mpeg'], opus: ['libopus', 'audio/ogg'], flac: ['flac', 'audio/flac'], aac: ['aac', 'audio/aac'] }[format]
  if (!codec) return { body: wav(pcm), type: 'audio/wav' }
  try {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', '-', '-c:a', codec[0]]
    args.push('-f', { mp3: 'mp3', opus: 'ogg', aac: 'adts', flac: 'flac' }[format])
    args.push('-')
    return { body: await runFfmpeg(args, pcm), type: codec[1] }
  } catch {
    return { body: wav(pcm), type: 'audio/wav' }
  }
}

function outputName() {
  return `fake-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.wav`
}

function saveOutput(pcm, text, mode) {
  const name = outputName()
  writeFileSync(path.join(outputsDir, name), wav(pcm))
  writeFileSync(
    path.join(outputsDir, `${name}.json`),
    JSON.stringify({ name, mode, text: text.slice(0, 200), seed: 42, cfg_scale: 1, created: Math.floor(Date.now() / 1000) }),
  )
  return name
}

if (idleUnload > 0) {
  setInterval(() => {
    if (loaded && !busy && Date.now() - lastUse >= idleUnload * 1000) loaded = false
  }, 1000)
}

app.get('/health', async () => ({
  status: 'ok',
  sample_rate: sampleRate,
  ws_port: wsPort,
  loaded,
  busy,
  idle_seconds: busy ? 0 : Math.floor((Date.now() - lastUse) / 1000),
  progress: null,
  eta_seconds: null,
}))

app.post('/v1/load', async () => {
  loaded = true
  return { loaded }
})

app.post('/v1/unload', async (req, reply) => {
  if (busy) return reply.code(409).send({ error: 'busy' })
  loaded = false
  return { loaded }
})

function readSpeechFields(fields) {
  const get = (name) => {
    const value = fields.get(name)
    return typeof value === 'string' && value.length > 0 ? value : null
  }
  const input = get('input') ?? get('text')
  const voice = get('voice') ?? get('voice_id')
  const refText = get('ref_text')
  const instructions = get('instructions') ?? get('instruction')
  return { input, voice, refText, instructions, format: get('response_format') ?? get('format') ?? 'mp3' }
}

async function speech(req, reply) {
  if (failSpeech) return reply.code(503).send({ error: { message: 'fake engine 被要求失败' } })
  if (!loaded) return reply.code(503).send({ error: 'the model could not be loaded' })
  if (busy) return reply.code(409).send({ error: 'busy' })

  let fields = new Map()
  let json = null
  let hasRef = false
  if (req.isMultipart()) {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer()
        if (part.fieldname === 'ref_audio' && buffer.length > 0) hasRef = true
      } else fields.set(part.fieldname, part.value)
    }
  } else {
    json = req.body ?? {}
  }

  const input = readSpeechFields(fields)
  if (json && typeof json === 'object') {
    fields = new Map()
    for (const [key, value] of Object.entries(json)) fields.set(key, typeof value === 'string' ? value : JSON.stringify(value))
    if (json.voice && typeof json.voice === 'object') fields.set('voice', json.voice.id)
    Object.assign(input, readSpeechFields(fields))
  }
  if (!input.input) return reply.code(400).send({ error: 'input is required' })
  if (input.voice && !voices.has(input.voice)) {
    return reply.code(404).send({ error: `unknown voice ${input.voice}` })
  }

  busy = true
  reply.raw.on('close', () => {
    busy = false
    lastUse = Date.now()
  })

  const pcm = tonePcm(input.input, Number(fields.get('seed') ?? 42) || 42)
  const mode = input.voice || hasRef ? 'clone' : 'design'
  const name = saveOutput(pcm, input.input, mode)
  const { body, type } = await encode(pcm, input.format)
  const wantsSse = json?.stream_format === 'sse'

  reply.raw.setHeader('X-Sample-Rate', String(sampleRate))
  reply.raw.setHeader('X-Output-File', name)
  reply.raw.setHeader('Cache-Control', 'no-store')
  reply.raw.setHeader('Content-Type', wantsSse ? 'text/event-stream' : type)
  reply.hijack()

  const chunks = []
  const size = Math.max(2400, Math.floor(body.length / 4))
  for (let at = 0; at < body.length; at += size) chunks.push(body.subarray(at, at + size))
  if (chunks.length === 0) chunks.push(Buffer.alloc(0))

  void (async () => {
    try {
      for (const chunk of chunks) {
        await sleep(speechDelay)
        if (wantsSse) {
          reply.raw.write(`data: ${JSON.stringify({ type: 'speech.audio.delta', audio: chunk.toString('base64') })}\n\n`)
        } else {
          reply.raw.write(chunk)
        }
      }
      if (wantsSse) {
        reply.raw.write('data: {"type":"speech.audio.done","usage":{"input_tokens":0,"output_tokens":0,"total_tokens":0}}\n\n')
      }
      reply.raw.end()
    } finally {
      busy = false
      lastUse = Date.now()
    }
  })()
  return reply
}

app.post('/v1/audio/speech', speech)

app.post('/v1/audio/convert', async (req, reply) => {
  if (busy) return reply.code(409).send({ error: 'busy' })
  busy = true
  let source = 0
  let voiceId = null
  let refText = null
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer()
        if (part.fieldname === 'source') source = buffer.length
      } else if (part.fieldname === 'voice_id') voiceId = part.value
      else if (part.fieldname === 'ref_text') refText = part.value
    }
  } finally {
    busy = false
    lastUse = Date.now()
  }
  if (source === 0) return reply.code(400).send({ error: 'source is required' })
  if (!voiceId && !refText) return reply.code(400).send({ error: 'voice_id or ref_text is required' })
  const pcm = tonePcm('x'.repeat(Math.min(80, Math.floor(source / 400))), 7)
  const name = saveOutput(pcm, refText ?? '', 'converted')
  reply.header('X-Sample-Rate', String(sampleRate))
  reply.header('X-Output-File', name)
  return reply.type('audio/pcm').send(pcm)
})

app.get('/v1/voices', async () => [...voices.values()])
app.post('/v1/voices', async (req, reply) => {
  let name = null
  let refText = null
  let description = ''
  let bytes = 0
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      const buffer = await part.toBuffer()
      if (part.fieldname === 'ref_audio') bytes = buffer.length
    } else if (part.fieldname === 'name') name = part.value
    else if (part.fieldname === 'ref_text') refText = part.value
    else if (part.fieldname === 'description') description = part.value
  }
  if (!name || !refText || bytes === 0) return reply.code(400).send({ error: 'ref_audio, ref_text and name are required' })
  const voice = { id: name, frames: Math.floor(bytes / 100), seconds: Math.round((bytes / 48_000) * 10) / 10, saved: true, ref_text: refText, description }
  voices.set(name, voice)
  writeFileSync(path.join(voicesDir, `${name}.breeze`), JSON.stringify(voice))
  return voice
})
app.get('/v1/voices/:id', async (req, reply) => {
  const voice = voices.get(req.params.id)
  return voice ?? reply.code(404).send({ error: 'unknown voice' })
})
app.patch('/v1/voices/:id', async (req, reply) => {
  const voice = voices.get(req.params.id)
  if (!voice) return reply.code(404).send({ error: 'unknown voice' })
  if (typeof req.body?.description === 'string') voice.description = req.body.description
  return voice
})
app.delete('/v1/voices/:id', async (req, reply) => {
  if (!voices.delete(req.params.id)) return reply.code(404).send({ error: 'unknown voice' })
  return { deleted: req.params.id, file_kept: true }
})

app.get('/v1/outputs', async () => {
  return readdirSync(outputsDir)
    .filter((name) => name.endsWith('.wav'))
    .map((name) => {
      const file = path.join(outputsDir, name)
      let sidecar = {}
      try {
        sidecar = JSON.parse(readFileSync(`${file}.json`, 'utf8'))
      } catch {
        /* no sidecar */
      }
      return { name, bytes: statSync(file).size, mtime: Math.floor(statSync(file).mtimeMs / 1000), mode: sidecar.mode ?? '', text: sidecar.text ?? '' }
    })
})
app.get('/v1/outputs/:name', async (req, reply) => {
  try {
    return reply.type('audio/wav').send(readFileSync(path.join(outputsDir, req.params.name)))
  } catch {
    return reply.code(404).send({ error: 'not found' })
  }
})
app.delete('/v1/outputs/:name', async (req) => {
  rmSync(path.join(outputsDir, req.params.name), { force: true })
  rmSync(path.join(outputsDir, `${req.params.name}.json`), { force: true })
  return { deleted: true }
})

const wss = new WebSocketServer({ port: wsPort })
wss.on('connection', (socket) => {
  const send = (value) => socket.send(JSON.stringify(value))
  let speaking = 0
  send({ type: 'ready', sample_rate: sampleRate, format: 's16le' })
  socket.on('message', (data, isBinary) => {
    if (isBinary) return
    const message = JSON.parse(data.toString())
    if (message.type === 'start') {
      send({ type: 'started', voice_id: message.voice_id ?? null })
    } else if (message.type === 'text' || message.type === 'flush' || message.type === 'end') {
      const text = message.text ?? ''
      if (!text && message.type !== 'end') return
      send({ type: 'speaking', text })
      const pcm = tonePcm(text || 'done', 3)
      const turn = ++speaking
      const chunks = Math.max(1, Math.floor(pcm.length / 4800))
      let sent = 0
      const pump = () => {
        const start = Math.floor((pcm.length / chunks) * sent)
        socket.send(pcm.subarray(start, start + Math.floor(pcm.length / chunks)))
        if (++sent >= chunks) {
          if (message.type === 'end' && turn === speaking) send({ type: 'done' })
          return
        }
        setTimeout(pump, speechDelay / 4)
      }
      setTimeout(pump, speechDelay / 4)
    } else if (message.type === 'cancel') {
      speaking++
      send({ type: 'cancelled' })
    } else if (message.type === 'instruction') {
      send({ type: 'instruction_set' })
    }
  })
})

await app.listen({ host: '127.0.0.1', port })
console.log(`fake breeze on ${port}, ws ${wsPort}, outputs ${outputsDir}`)
