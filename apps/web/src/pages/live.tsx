import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/components/toast'
import { listVoices, wsUrl } from '@/lib/api'
import { voiceLabel } from '@/components/voice-picker'
import type { Voice } from '@breeze/shared'

const BUFFER_SECONDS = 1.2

export function LivePage() {
  const toast = useToast()
  const [voices, setVoices] = useState<Voice[]>([])
  const [voice, setVoice] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [connected, setConnected] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const socket = useRef<WebSocket | null>(null)
  const context = useRef<AudioContext | null>(null)
  const nextAt = useRef(0)
  const pending = useRef<ArrayBuffer[]>([])
  const sources = useRef<AudioBufferSourceNode[]>([])

  useEffect(() => {
    listVoices()
      .then((list) => {
        setVoices(list)
        setVoice(list.find((item) => item.preset)?.id ?? list[0]?.id ?? null)
      })
      .catch((error: Error) => toast.show(error.message, 'error'))
    return () => {
      socket.current?.close()
      void context.current?.close()
    }
  }, [toast])

  const append = (line: string) => setLog((current) => [...current.slice(-40), line])

  const playChunk = (data: ArrayBuffer) => {
    const audio = context.current
    if (!audio) return
    if (nextAt.current < audio.currentTime) nextAt.current = audio.currentTime + BUFFER_SECONDS
    const samples = new Int16Array(data)
    if (samples.length === 0) return
    const buffer = audio.createBuffer(1, samples.length, 24_000)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) channel[i] = (samples[i] ?? 0) / 32768
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    source.start(Math.max(nextAt.current, audio.currentTime))
    nextAt.current = Math.max(nextAt.current, audio.currentTime) + buffer.duration
    sources.current.push(source)
    source.onended = () => {
      sources.current = sources.current.filter((entry) => entry !== source)
    }
  }

  /** Holds a small cushion before playing; `done` drains the rest. */
  const schedule = (data: ArrayBuffer) => {
    pending.current.push(data)
    const total = pending.current.reduce((sum, item) => sum + item.byteLength / 2 / 24_000, 0)
    if (total < BUFFER_SECONDS) return
    const item = pending.current.shift()
    if (item) playChunk(item)
  }

  const connect = async () => {
    if (connected) return
    const audio = context.current ?? new AudioContext()
    context.current = audio
    await audio.resume()
    nextAt.current = 0
    const ws = new WebSocket(wsUrl())
    ws.binaryType = 'arraybuffer'
    socket.current = ws
    ws.onopen = () => {
      setConnected(true)
      setLog([])
      append('连接好了，可以开始说。')
    }
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') {
        schedule(event.data as ArrayBuffer)
        return
      }
      const message = JSON.parse(event.data) as { type: string; text?: string; message?: string }
      if (message.type === 'ready') {
        ws.send(JSON.stringify({ type: 'start', voice_id: voice }))
      } else if (message.type === 'speaking') append(`正在说：${message.text ?? ''}`)
      else if (message.type === 'queued') append('排队等显卡')
      else if (message.type === 'cancelled') append('已打断')
      else if (message.type === 'done') {
        for (const item of pending.current.splice(0)) playChunk(item)
      }
      else if (message.type === 'error') append(`出错：${message.message ?? ''}`)
    }
    ws.onclose = () => {
      setConnected(false)
    }
    ws.onerror = () => toast.show('连接断开', 'error')
  }

  const send = (payload: Record<string, string>) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return
    socket.current.send(JSON.stringify(payload))
  }

  const stopAudio = () => {
    for (const source of sources.current) {
      try {
        source.stop()
      } catch {
        /* 已经停了 */
      }
    }
    sources.current = []
    pending.current = []
    nextAt.current = 0
  }

  const end = () => {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify({ type: 'end', text: '' }))
    setTimeout(() => {
      if (socket.current !== ws) return
      ws.close()
      setConnected(false)
    }, 1200)
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">实时</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          边写边出声，一句话说完就开始。可以中途改语气，也可以随时打断。
        </p>
      </div>

      <div className="flex gap-2">
        <select className="field flex-1" value={voice ?? ''} disabled={connected} onChange={(event) => setVoice(event.target.value || null)}>
          {voices.map((item) => (
            <option key={item.id} value={item.id}>
              {voiceLabel(item)}
            </option>
          ))}
        </select>
        {connected ? (
          <Button variant="outline" onClick={end}>
            结束
          </Button>
        ) : (
          <Button onClick={() => void connect()}>连接</Button>
        )}
        <Button variant="seal" disabled={!connected} onClick={() => {
            stopAudio()
            send({ type: 'cancel' })
          }}>
          打断
        </Button>
      </div>

      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="写一句，点「送入」；句子结束就会开始说。"
        className="min-h-32"
        disabled={!connected}
      />

      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!connected || !text.trim()}
          onClick={() => {
            send({ type: 'text', text })
            setText('')
          }}
        >
          送入
        </Button>
        <Button variant="outline" disabled={!connected || !text.trim()} onClick={() => {
          send({ type: 'flush', text })
          setText('')
        }}>
          现在就说完
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          ['耳语', 'Speak in a hushed, breathy whisper.'],
          ['正常', 'Speak clearly and naturally.'],
          ['慢一点', 'Speak slowly and calmly.'],
          ['兴奋', 'Speak in an excited, lively voice.'],
        ].map(([label, instruction]) => (
          <button
            key={label}
            type="button"
            disabled={!connected}
            onClick={() => send({ type: 'instruction', instruction: instruction ?? '' })}
            className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent disabled:opacity-40"
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-32 rounded-2xl border bg-card p-3 text-xs leading-6 text-muted-foreground" aria-live="polite">
        {log.length === 0 ? '还没有连接。' : log.map((line, index) => <p key={index}>{line}</p>)}
      </div>
    </div>
  )
}
