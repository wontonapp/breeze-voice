import { useEffect, useRef, useState } from 'react'

import { Download, Pause, Play, X } from '@/components/icons'
import { duration } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Sticky result bar: plays the fresh take, progress and download in reach. */
export function MiniPlayer({
  src,
  timestamp,
  onDownload,
  onClose,
}: {
  src: string
  timestamp: number
  onDownload: () => void
  onClose: () => void
}) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [total, setTotal] = useState(0)
  const bars = 44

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
    void element.play().catch(() => {})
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

  const fraction = total > 0 ? Math.min(current / total, 1) : 0

  return (
    <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 px-3 sm:bottom-6">
      <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl border bg-popover/95 p-2.5 pl-3 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? '暂停' : '播放'}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground active:scale-95"
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex h-6 items-end gap-[2px]" aria-hidden>
            {Array.from({ length: bars }).map((_, index) => (
              <span
                key={index}
                className={cn(
                  'w-[3px] rounded-full transition-colors',
                  index / bars <= fraction ? 'bg-seal' : 'bg-muted-foreground/35',
                )}
                style={{ height: `${20 + Math.abs(Math.sin(index * 1.7)) * 70}%` }}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[0.65rem] text-muted-foreground tabular-nums">
            <span>{new Date(timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {duration(total || 0)}</span>
            <span>{duration(current)} / {duration(total || 0)}</span>
          </div>
        </div>
        <button type="button" aria-label="下载" onClick={onDownload} className="grid size-8 place-items-center rounded-lg hover:bg-accent">
          <Download className="size-4" />
        </button>
        <button type="button" aria-label="收起播放器" onClick={onClose} className="grid size-8 place-items-center rounded-lg hover:bg-accent">
          <X className="size-4" />
        </button>
      </div>
    </div>
  )
}
