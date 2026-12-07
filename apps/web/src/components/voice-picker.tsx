import { Mic, Play, Sparkles } from '@/components/icons'
import { VoiceAvatar } from '@/components/voice-avatar'
import type { Voice } from '@breeze/shared'
import { cn } from '@/lib/utils'

export const PRESET_LABELS: Record<string, string> = {
  'preset-warm-woman': '温柔女声',
  'preset-clear-man': '沉稳男声',
  'preset-young-girl': '清亮少女',
  'preset-anchor': '新闻播报',
  'preset-storyteller': '低沉讲述',
}

export function voiceLabel(voice: Voice): string {
  return PRESET_LABELS[voice.id] || voice.description || voice.id
}

export function voiceSubtitle(voice: Voice): string {
  return voice.preset ? voice.description || '自带声音' : voice.seconds ? `参考 ${voice.seconds} 秒` : '录音参考'
}

export function VoicePicker({
  voices,
  selected,
  onSelect,
  onRecord,
  onPreview,
  playing,
}: {
  voices: Voice[]
  selected: string | null
  onSelect: (id: string | null) => void
  onRecord: () => void
  onPreview: (voice: Voice) => void
  playing: string | null
}) {
  const cards = voices.slice(0, 12)

  return (
    <div className="scroll-hint-x -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={cn(
          'flex w-[7.5rem] shrink-0 flex-col items-start gap-1.5 rounded-2xl border p-3 text-left',
          selected === null ? 'border-foreground/50 bg-secondary' : 'bg-card',
        )}
      >
        <span className="grid size-8 place-items-center rounded-full bg-secondary">
          <Sparkles className="size-4" />
        </span>
        <span className="text-sm font-medium">设计一个</span>
        <span className="text-[0.7rem] text-muted-foreground">按描述生成</span>
      </button>
      {cards.map((voice) => (
        <div
          key={voice.id}
          className={cn(
            'relative flex w-[8.5rem] shrink-0 flex-col items-start gap-1.5 rounded-2xl border p-3 text-left',
            selected === voice.id ? 'border-foreground/50 bg-secondary' : 'bg-card',
          )}
        >
          <button type="button" onClick={() => onSelect(voice.id)} className="flex w-full flex-col items-start gap-1.5 text-left">
            <VoiceAvatar id={voice.id} name={voiceLabel(voice)} className="size-8" />
            <span className="w-full truncate text-sm font-medium">{voiceLabel(voice)}</span>
            <span className="w-full truncate text-[0.7rem] text-muted-foreground">{voiceSubtitle(voice)}</span>
          </button>
          <button
            type="button"
            aria-label={`试听 ${voiceLabel(voice)}`}
            onClick={() => onPreview(voice)}
            className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-card/80 text-muted-foreground hover:text-foreground"
          >
            <Play className={cn('size-3.5', playing === voice.id && 'animate-pulse')} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={onRecord}
        className="flex w-[8rem] shrink-0 flex-col items-start gap-1.5 rounded-2xl border border-dashed p-3 text-left text-muted-foreground"
      >
        <span className="grid size-8 place-items-center rounded-full bg-secondary text-foreground">
          <Mic className="size-4" />
        </span>
        <span className="text-sm font-medium text-foreground">克隆自己的</span>
        <span className="text-[0.7rem]">录十秒</span>
      </button>
    </div>
  )
}
