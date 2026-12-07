import { useEffect, useState } from 'react'

import { CircleAlert, Upload } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { AudioPlayer } from '@/components/audio-player'
import { useToast } from '@/components/toast'
import { voiceLabel } from '@/components/voice-picker'
import { ApiError, convert, listVoices } from '@/lib/api'
import type { Voice } from '@breeze/shared'

export function ConvertPage() {
  const toast = useToast()
  const [voices, setVoices] = useState<Voice[]>([])
  const [voice, setVoice] = useState<string | null>(null)
  const [source, setSource] = useState<File | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [keep, setKeep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listVoices()
      .then((list) => {
        setVoices(list)
        setVoice(list.find((item) => item.preset)?.id ?? list[0]?.id ?? null)
      })
      .catch((err: Error) => setError(err.message))
  }, [])

  const submit = async () => {
    if (!source) {
      setError('先选一段要被变声的录音。')
      return
    }
    if (!voice) {
      setError('选一个目标声音。')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      form.set('source', source, source.name)
      form.set('voice_id', voice)
      form.set('keep_acoustic', String(keep))
      form.set('format', 'wav')
      const { blob } = await convert(form)
      if (result) URL.revokeObjectURL(result)
      setResult(URL.createObjectURL(blob))
      toast.show('转换好了')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '转换失败，再试一次。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">声音转换</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          保留原来的语气和节奏，把说话的人换成另一个声音。普通说话不用动高级设置。
        </p>
      </div>

      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed py-6 text-sm text-muted-foreground hover:text-foreground">
        <Upload className="size-4" /> {source ? source.name : '选择一段录音（m4a、mp3、wav 都行）'}
        <input
          type="file"
          accept="audio/*,.m4a,.mp3,.wav,.ogg,.opus,.flac,.aac,.webm"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null
            setSource(file)
            if (url) URL.revokeObjectURL(url)
            setUrl(file ? URL.createObjectURL(file) : null)
            event.target.value = ''
          }}
        />
      </label>
      {url ? <AudioPlayer src={url} /> : null}

      <label className="grid gap-1.5 text-xs text-muted-foreground">
        换成谁的声音
        <select className="field" value={voice ?? ''} onChange={(event) => setVoice(event.target.value || null)}>
          {voices.map((item) => (
            <option key={item.id} value={item.id}>
              {voiceLabel(item)}
            </option>
          ))}
        </select>
      </label>

      <details className="rounded-xl border px-3 py-2.5 text-sm">
        <summary className="text-xs text-muted-foreground">高级</summary>
        <label className="mt-3 grid gap-1 text-xs text-muted-foreground">
          保留原音高轮廓（{keep}）：唱歌可以试 1，普通说话用 0
          <input type="range" min={0} max={2} step={1} value={keep} onChange={(event) => setKeep(Number(event.target.value))} />
        </label>
      </details>

      {error ? (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      ) : null}

      <Button onClick={() => void submit()} disabled={busy || !source}>
        {busy ? '转换中' : '开始转换'}
      </Button>

      {result ? (
        <section className="rounded-2xl border bg-card p-3">
          <AudioPlayer
            src={result}
            onDownload={() => {
              const anchor = document.createElement('a')
              anchor.href = result
              anchor.download = 'breeze-converted.wav'
              anchor.click()
            }}
          />
        </section>
      ) : null}
    </div>
  )
}
