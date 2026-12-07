import { useEffect, useRef, useState } from 'react'

import { Download, Pause, Play } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { duration } from '@/lib/format'
import { cn } from '@/lib/utils'

export function AudioPlayer({
  src,
  onDownload,
  compact = false,
}: {
  src: string
  onDownload?: () => void
  compact?: boolean
}) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [total, setTotal] = useState(0)

  useEffect(() => {
    const element = new Audio(src)
    element.preload = 'metadata'
    element.onloadedmetadata = () => setTotal(element.duration || 0)
    element.ontimeupdate = () => setCurrent(element.currentTime)
    element.onplay = () => setPlaying(true)
    element.onpause = () => setPlaying(false)
    element.onended = () => {
      setPlaying(false)
      setCurrent(0)
    }
    audio.current = element
    return () => {
      element.pause()
      element.src = ''
    }
  }, [src])

  const toggle = () => {
    const element = audio.current
    if (!element) return
    if (element.paused) void element.play()
    else element.pause()
  }

  return (
    <div className={cn('flex items-center gap-3', compact ? 'py-1' : 'rounded-2xl border bg-card p-3')}>
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? '暂停' : '播放'}
        className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground active:scale-95"
      >
        {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={Math.max(total, 0.1)}
          step={0.05}
          value={Math.min(current, total)}
          onChange={(event) => {
            const element = audio.current
            if (!element) return
            element.currentTime = Number(event.target.value)
          }}
          aria-label="播放进度"
          className="w-full"
        />
        <div className="flex justify-between text-[0.68rem] text-muted-foreground tabular-nums">
          <span>{duration(current)}</span>
          <span>{total ? duration(total) : '—'}</span>
        </div>
      </div>
      {onDownload ? (
        <Button variant="ghost" size="icon-sm" aria-label="下载" onClick={onDownload}>
          <Download className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}
