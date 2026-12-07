import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { Download, History, Pencil, Play, Search, Star, Trash } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Empty } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { AudioPlayer } from '@/components/audio-player'
import { useToast } from '@/components/toast'
import { ApiError, deleteOutput, downloadOutput, fileUrl, listOutputs, listVoices, starOutput } from '@/lib/api'
import { KIND_LABELS, OUTPUT_KINDS, type Output, type OutputKind, type Voice } from '@breeze/shared'
import { PRESET_LABELS, voiceLabel } from '@/components/voice-picker'
import { relativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'

export function HistoryPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const [items, setItems] = useState<Output[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | OutputKind>('all')
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [voiceNames, setVoiceNames] = useState<Record<string, string>>({})
  const loadSeq = useRef(0)

  const load = useCallback(
    async (append: boolean, nextCursor?: string | null) => {
      const seq = ++loadSeq.current
      setError(null)
      try {
        const page = await listOutputs({ q: query.trim() || undefined, kind, cursor: nextCursor ?? undefined })
        if (seq !== loadSeq.current) return
        setItems((current) => (append && current ? [...current, ...page.outputs] : page.outputs))
        setCursor(page.nextCursor)
      } catch (err) {
        if (seq === loadSeq.current) setError(err instanceof ApiError ? err.message : '加载失败')
      }
    },
    [kind, query],
  )

  useEffect(() => {
    listVoices()
      .then((voices: Voice[]) => setVoiceNames(Object.fromEntries(voices.map((voice) => [voice.id, voiceLabel(voice)]))))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => void load(false), query ? 250 : 0)
    return () => clearTimeout(timer)
  }, [load, query])

  const remove = async (id: string) => {
    try {
      await deleteOutput(id)
      setItems((current) => current?.filter((item) => item.id !== id) ?? null)
      toast.show('已删除')
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : '删除失败', 'error')
    }
  }

  const download = async (item: Output) => {
    const format = item.formats.includes('mp3') ? 'mp3' : 'wav'
    try {
      await downloadOutput(item.id, format, `breeze-${item.id}`)
    } catch {
      toast.show('下载失败', 'error')
    }
  }

  const reuse = (item: Output) => {
    localStorage.setItem('breeze-draft', item.text)
    navigate('/')
  }

  const toggleStar = async (item: Output) => {
    try {
      const next = await starOutput(item.id, !item.starred)
      setItems((current) => current?.map((entry) => (entry.id === next.id ? next : entry)) ?? null)
    } catch {
      toast.show('标记失败', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold tracking-tight">历史</h1>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜文案或声音" className="pl-9" />
        </div>
        <select className="field w-28 shrink-0" value={kind} onChange={(event) => setKind(event.target.value as 'all' | OutputKind)}>
          <option value="all">全部</option>
          {OUTPUT_KINDS.map((value) => (
            <option key={value} value={value}>
              {KIND_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error} <button className="underline" onClick={() => void load(false)}>重试</button>
        </div>
      ) : null}

      {items === null && !error ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-24" />
          ))}
        </div>
      ) : null}

      {items && items.length === 0 ? (
        <Empty icon={<History />} title={query ? '没有匹配的记录' : kind !== 'all' ? '这个分类还没有记录' : '还没有生成过'}>
          {query ? '换个词试试。' : '去创作页说上一句，生成的声音会自动留在这里。'}
        </Empty>
      ) : null}

      <div className="grid gap-2">
        {items?.map((item) => (
          <article key={item.id} className="rounded-2xl border bg-card p-3">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 rounded-md bg-secondary px-1.5 py-0.5 text-[0.65rem] text-muted-foreground">
                {item.kind === 'clone' && item.voice && PRESET_LABELS[item.voice] ? '朗读' : KIND_LABELS[item.kind]}
              </span>
              <p className="line-clamp-2 min-w-0 flex-1 text-sm leading-6">{item.text || (item.kind === 'converted' ? '声音转换' : '没有文案')}</p>
              <button
                type="button"
                aria-label={item.starred ? '取消标记' : '标记'}
                onClick={() => void toggleStar(item)}
                className={cn('shrink-0', item.starred ? 'text-warn' : 'text-muted-foreground')}
              >
                <Star className={cn('size-4', item.starred && 'fill-current')} />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[0.7rem] text-muted-foreground">
              <span>{relativeTime(item.createdAt)}</span>
              <span>·</span>
              <span>{item.durationSec} 秒</span>
              {item.voice ? (
                <>
                  <span>·</span>
                  <span className="truncate">{voiceNames[item.voice] ?? '我的声音'}</span>
                </>
              ) : null}
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="icon-sm" aria-label="播放" onClick={() => setOpen(open === item.id ? null : item.id)}>
                  <Play className="size-4" />
                </Button>
                <a
                  className="grid size-8 place-items-center rounded-lg hover:bg-accent"
                  aria-label="下载"
                  href={fileUrl(item.id, item.formats.includes('mp3') ? 'mp3' : 'wav', true)}
                  onClick={(event) => {
                    event.preventDefault()
                    void download(item)
                  }}
                >
                  <Download className="size-4" />
                </a>
                <Button variant="ghost" size="icon-sm" aria-label="复用文案" title="复用文案" onClick={() => reuse(item)}>
                  <Pencil className="size-4" />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label="删除" onClick={() => void remove(item.id)}>
                  <Trash className="size-4" />
                </Button>
              </div>
            </div>
            {open === item.id ? <div className="mt-2"><AudioPlayer src={fileUrl(item.id)} compact /></div> : null}
          </article>
        ))}
      </div>

      {cursor ? (
        <Button variant="outline" onClick={() => void load(true, cursor)}>
          加载更多
        </Button>
      ) : null}
    </div>
  )
}
