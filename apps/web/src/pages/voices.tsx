import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { Play, Plus, Trash, Volume2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/toast'
import { ApiError, deleteVoice, listVoices } from '@/lib/api'
import { voiceLabel, voiceSubtitle } from '@/components/voice-picker'
import { VoiceAvatar } from '@/components/voice-avatar'
import { useVoicePreview } from '@/lib/use-voice-preview'
import type { Voice } from '@breeze/shared'

export function VoicesPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const [voices, setVoices] = useState<Voice[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Voice | null>(null)
  const preview = useVoicePreview()

  const load = () => {
    setError(null)
    listVoices()
      .then(setVoices)
      .catch((err: Error) => setError(err.message))
  }

  useEffect(load, [])

  const remove = async () => {
    if (!removing) return
    try {
      await deleteVoice(removing.id)
      setVoices((current) => current?.filter((voice) => voice.id !== removing.id) ?? null)
      toast.show('已删除')
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : '删除失败', 'error')
    } finally {
      setRemoving(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold tracking-tight">声音</h1>
        <Button size="sm" onClick={() => navigate('/voices/new')}>
          <Plus className="size-4" /> 新建
        </Button>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error}{' '}
          <button className="underline" onClick={load}>
            重试
          </button>
        </div>
      ) : null}

      {voices === null && !error ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-20" />
          ))}
        </div>
      ) : null}

      {voices && voices.length === 0 ? (
        <Empty icon={<Volume2 />} title="还没有声音">
          录一段十秒的自己的声音，或者先用创作页里的「设计一个」。
        </Empty>
      ) : null}

      <div className="grid gap-2">
        {voices?.map((voice) => (
          <div key={voice.id} className="flex items-center gap-3 rounded-2xl border bg-card p-3">
            <VoiceAvatar id={voice.id} name={voiceLabel(voice)} className="size-10 text-base" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[0.95rem] font-medium">{voiceLabel(voice)}</p>
              <p className="truncate text-xs text-muted-foreground">{voiceSubtitle(voice)}</p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`试听 ${voiceLabel(voice)}`}
              onClick={() => void preview.preview(voice)}
              disabled={preview.playing !== null}
            >
              <Play className={preview.playing === voice.id ? 'size-4 animate-pulse' : 'size-4'} />
            </Button>
            {voice.preset ? null : (
              <Button variant="ghost" size="icon-sm" aria-label={`删除 ${voiceLabel(voice)}`} onClick={() => setRemoving(voice)}>
                <Trash className="size-4" />
              </Button>
            )}
          </div>
        ))}
      </div>

      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>删除「{removing ? voiceLabel(removing) : ''}」？</DialogTitle>
            <DialogDescription>已经生成的历史不会受影响。自带的预设声音会在服务重启后再出现。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
