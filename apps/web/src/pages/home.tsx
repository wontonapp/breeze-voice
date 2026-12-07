import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { CircleAlert, Play } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { VoicePicker } from '@/components/voice-picker'
import { useVoicePreview } from '@/lib/use-voice-preview'
import { usePlayer } from '@/lib/player'
import { useToast } from '@/components/toast'
import { ApiError, listVoices, speak } from '@/lib/api'
import { SPEECH_TEXT_MAX, SPEED_MAX, SPEED_MIN, type SpeechFormat, type Voice } from '@breeze/shared'

const CHIPS = [
  ['笑', '[笑]'],
  ['叹气', '[叹气]'],
  ['轻喘', '[轻喘]'],
  ['气声', '[气声]'],
]
const SAMPLE = '晚上好呀。今天过得怎么样？要不要一起出去走走，顺便买点热的东西喝。'

export function HomePage() {
  const navigate = useNavigate()
  const toast = useToast()
  const [voices, setVoices] = useState<Voice[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [text, setText] = useState(() => localStorage.getItem('breeze-draft') ?? '')
  const [instructions, setInstructions] = useState('')
  const [cfg, setCfg] = useState(1)
  const [seed, setSeed] = useState<number | ''>('')
  const [speed, setSpeed] = useState(1)
  const [format, setFormat] = useState<SpeechFormat>('wav')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const preview = useVoicePreview()
  const { current, play } = usePlayer()
  const area = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    listVoices()
      .then((list) => {
        setVoices(list)
        const stored = localStorage.getItem('breeze-voice')
        if (stored && list.some((voice) => voice.id === stored)) setSelected(stored)
        else if (list.length > 0) setSelected(list.find((voice) => voice.preset)?.id ?? list[0]!.id)
      })
      .catch((err: Error) => setError(err.message))
  }, [])

  useEffect(() => {
    if (selected) localStorage.setItem('breeze-voice', selected)
    else localStorage.removeItem('breeze-voice')
  }, [selected])

  useEffect(() => {
    localStorage.setItem('breeze-draft', text)
  }, [text])

  const insert = (chip: string) => {
    const node = area.current
    const at = node?.selectionStart ?? text.length
    setText(text.slice(0, at) + chip + text.slice(at))
    requestAnimationFrame(() => {
      node?.focus()
      node?.setSelectionRange(at + chip.length, at + chip.length)
    })
  }

  const submit = async () => {
    setError(null)
    if (!text.trim()) {
      setError('先写点要说的内容。')
      area.current?.focus()
      return
    }
    if (!selected && !instructions.trim()) {
      setError('选一个声音，或者在上面的描述里写一句你想要的音色。')
      return
    }
    setBusy(true)
    try {
      const { blob, outputId } = await speak({
        input: text,
        voice: selected ?? undefined,
        instructions: instructions.trim() || undefined,
        responseFormat: format,
        speed,
        cfgScale: cfg === 1 ? undefined : cfg,
        seed: seed === '' ? undefined : seed,
      })
      play({ url: URL.createObjectURL(blob), id: outputId, at: Date.now(), format })
      toast.show('好了，已经存进历史')
    } catch (err) {
      const message = err instanceof ApiError ? err.message : '连不上服务，检查一下网络或服务状态。'
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h1 className="text-lg font-semibold tracking-tight">1 · 选一个声音</h1>
          <div className="flex gap-3 text-xs text-muted-foreground">
            <Link to="/convert" className="hover:text-foreground">转换声音</Link>
            <Link to="/voices" className="hover:text-foreground">
              管理
            </Link>
          </div>
        </div>
        <VoicePicker
          voices={voices}
          selected={selected}
          onSelect={setSelected}
          onRecord={() => navigate('/voices/new')}
          onPreview={(voice) => void preview.preview(voice)}
          playing={preview.playing}
        />
        {selected === null ? (
          <input
            className="field"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="描述你想要的音色，比如：低沉安静的男声，语速偏慢"
            maxLength={500}
          />
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold tracking-tight">2 · 想说什么</h2>
        <Textarea
          ref={area}
          value={text}
          onChange={(event) => setText(event.target.value.slice(0, SPEECH_TEXT_MAX))}
          placeholder="写一句话，或者一段。标点会让语气更自然。"
          className="min-h-40"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {CHIPS.map(([label, chip]) => (
            <button
              key={chip}
              type="button"
              onClick={() => insert(chip ?? '')}
              className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {label}
            </button>
          ))}
          {!text ? (
            <button
              type="button"
              onClick={() => setText(SAMPLE)}
              className="ml-auto rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent"
            >
              用一句示例
            </button>
          ) : (
            <span className="ml-auto text-[0.68rem] text-muted-foreground">
              {text.length}/{SPEECH_TEXT_MAX}
            </span>
          )}
        </div>
      </section>

      <details className="rounded-lg border bg-card px-4 py-3 text-sm">
        <summary className="font-medium">更多设置</summary>
        <div className="mt-4 grid gap-4">
          {selected ? (
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              演绎
              <input
                className="field"
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                placeholder="比如：轻声、慢一点、带点笑意"
              />
            </label>
          ) : null}
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            <span className="flex justify-between">
              <span>贴合描述（cfg {cfg.toFixed(1)}）</span>
              <span>1 自然 · 3 明显</span>
            </span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.5}
              value={cfg}
              onChange={(event) => setCfg(Number(event.target.value))}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              语速 {speed.toFixed(2)}×
              <input
                type="range"
                min={SPEED_MIN}
                max={SPEED_MAX}
                step={0.05}
                value={speed}
                onChange={(event) => setSpeed(Number(event.target.value))}
              />
            </label>
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              种子（同种子同结果）
              <input
                className="field"
                type="number"
                inputMode="numeric"
                value={seed}
                onChange={(event) => setSeed(event.target.value === '' ? '' : Number(event.target.value))}
                placeholder="随机"
              />
            </label>
          </div>
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            下载格式
            <select className="field" value={format} onChange={(event) => setFormat(event.target.value as SpeechFormat)}>
              <option value="wav">WAV（无损）</option>
              <option value="mp3">MP3（小）</option>
              <option value="opus">Opus（更小）</option>
              <option value="flac">FLAC</option>
              <option value="aac">AAC</option>
              <option value="pcm">PCM（裸流）</option>
            </select>
          </label>
        </div>
      </details>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" className="underline" onClick={submit}>
            重试
          </button>
        </div>
      ) : null}

      <Button size="lg" className="w-full" onClick={submit} disabled={busy || !text.trim()}>
        {busy ? (
          <>
            <span className="size-2 animate-breathe rounded-full bg-seal-foreground" /> 正在生成
          </>
        ) : (
          <>
            <Play className="size-5" /> 生成并播放
          </>
        )}
      </Button>

      {current ? (
        <div className="flex items-center justify-end gap-3 px-1 text-xs text-muted-foreground">
          <Link className="underline" to="/history">
            在历史里
          </Link>
        </div>
      ) : null}
    </div>
  )
}
