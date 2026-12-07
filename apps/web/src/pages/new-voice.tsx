import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { CircleAlert, Mic, Square, Upload } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { AudioPlayer } from '@/components/audio-player'
import { useToast } from '@/components/toast'
import { ApiError, createVoice } from '@/lib/api'
import { canRecord, Recorder } from '@/lib/recorder'
import { recordingName } from '@/lib/format'
import { RECORD_SCRIPT, VOICE_MAX_SECONDS } from '@breeze/shared'
import { cn } from '@/lib/utils'

type Stage = 'idle' | 'recording' | 'review' | 'saving'

export function NewVoicePage() {
  const navigate = useNavigate()
  const toast = useToast()
  const recorder = useRef<Recorder | null>(null)
  const [stage, setStage] = useState<Stage>('idle')
  const [level, setLevel] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [clip, setClip] = useState<{ blob: Blob; url: string; filename: string } | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [refText, setRefText] = useState(RECORD_SCRIPT)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number>(0)
  const supported = canRecord()

  useEffect(() => {
    return () => {
      clearInterval(timer.current)
      recorder.current?.cancel()
      if (clip) URL.revokeObjectURL(clip.url)
    }
  }, [clip])

  const start = async () => {
    setError(null)
    const next = new Recorder()
    recorder.current = next
    try {
      await next.start(setLevel)
      setStage('recording')
      setSeconds(0)
      timer.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= VOICE_MAX_SECONDS) void stop()
          return value + 1
        })
      }, 1000)
    } catch (err) {
      recorder.current = null
      setError(
        (err as Error).name === 'NotAllowedError'
          ? '没有麦克风权限。在浏览器地址栏里允许麦克风，或改用上传文件。'
          : '打不开麦克风，改用上传文件吧。',
      )
    }
  }

  const stop = async () => {
    clearInterval(timer.current)
    setLevel(0)
    const next = recorder.current
    if (!next) return
    const blob = await next.stop()
    recorder.current = null
    if (clip) URL.revokeObjectURL(clip.url)
    setClip({ blob, url: URL.createObjectURL(blob), filename: `voice.${next.mime.includes('mp4') ? 'm4a' : 'webm'}` })
    setName(recordingName('voice'))
    setStage('review')
  }

  const upload = async (file: File) => {
    setError(null)
    if (file.size > 25 * 1024 * 1024) {
      setError('文件太大了，换一段小一点的录音。')
      return
    }
    if (clip) URL.revokeObjectURL(clip.url)
    setClip({ blob: file, url: URL.createObjectURL(file), filename: file.name })
    setRefText('')
    setName(recordingName('voice'))
    setStage('review')
  }

  const save = async () => {
    if (!clip) return
    const finalName = name
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-|-$/g, '')
    if (!finalName) {
      setError('名字只能用字母、数字、- 和 _，至少留一个字符。')
      return
    }
    if (!refText.trim()) {
      setError('要填录音的原文，模型需要一个准确的底稿。')
      return
    }
    setStage('saving')
    setError(null)
    try {
      await createVoice(clip.blob, clip.filename, finalName, refText.trim(), description.trim())
      toast.show('声音建好了')
      navigate('/voices')
    } catch (err) {
      setStage('review')
      setError(err instanceof ApiError ? err.message : '保存失败，再试一次。')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">克隆自己的声音</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          在安静的地方，用正常的音量读下面这段。十秒左右就够，读得自然比读得标准更重要。
        </p>
      </div>

      <blockquote className="rounded-2xl border bg-card p-4 text-[1.05rem] leading-8">{RECORD_SCRIPT}</blockquote>

      {stage === 'idle' ? (
        supported ? (
          <Button size="lg" onClick={() => void start()}>
            <Mic className="size-5" /> 开始录音
          </Button>
        ) : (
          <p className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm text-warn-text">
            这个浏览器不能直接录音（iOS 需要 HTTPS）。用下面的上传也一样。
          </p>
        )
      ) : null}

      {stage === 'recording' ? (
        <div className="flex flex-col items-center gap-4 rounded-2xl border bg-card p-5">
          <div className="flex h-16 items-end gap-1" aria-hidden>
            {Array.from({ length: 16 }).map((_, index) => (
              <span
                key={index}
                className="w-1.5 rounded-full bg-seal transition-[height] duration-75"
                style={{ height: `${18 + Math.abs(Math.sin(index * 0.9) * 40) * level + level * 20}%` }}
              />
            ))}
          </div>
          <p className="font-mono text-lg tabular-nums">
            {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
          </p>
          <Button variant="seal" size="lg" onClick={() => void stop()}>
            <Square className="size-4" /> 读完，停止
          </Button>
        </div>
      ) : null}

      {stage === 'review' || stage === 'saving' ? (
        <div className="flex flex-col gap-4">
          {clip ? <AudioPlayer src={clip.url} /> : null}
          <div className="grid gap-3">
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              名字
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={64} />
            </label>
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              一句话描述（可选）
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="比如：我的声音，日常语气"
                maxLength={100}
              />
            </label>
            <details className="rounded-xl border px-3 py-2.5 text-sm">
              <summary className="text-xs text-muted-foreground">录音原文（默认就是上面那段）</summary>
              <Textarea className="mt-3 min-h-24 text-sm" value={refText} onChange={(event) => setRefText(event.target.value)} />
            </details>
          </div>
          {error ? (
            <p className="flex items-start gap-2 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setStage('idle')} disabled={stage === 'saving'}>
              重录
            </Button>
            <Button className="flex-1" onClick={() => void save()} disabled={stage === 'saving'}>
              {stage === 'saving' ? '保存中' : '保存声音'}
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 'idle' ? (
        <div className="flex flex-col gap-2">
          <p className="text-center text-xs text-muted-foreground">或者上传一段已有的录音（m4a、mp3、wav 都行）</p>
          <label
            className={cn(
              'flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed py-4 text-sm text-muted-foreground hover:text-foreground',
            )}
          >
            <Upload className="size-4" /> 选择文件
            <input
              type="file"
              accept="audio/*,.m4a,.mp3,.wav,.ogg,.opus,.flac,.aac,.webm"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void upload(file)
                event.target.value = ''
              }}
            />
          </label>
        </div>
      ) : null}
    </div>
  )
}
