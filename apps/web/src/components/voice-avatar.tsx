import { cn } from '@/lib/utils'

function hue(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360
  return hash
}

export function VoiceAvatar({ id, name, className }: { id: string; name: string; className?: string }) {
  const h = hue(id)
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center rounded-full text-[0.8rem] font-medium', className)}
      style={{
        background: `linear-gradient(145deg, oklch(0.93 0.02 ${h}), oklch(0.82 0.035 ${h}))`,
        color: 'oklch(0.32 0.02 ' + h + ')',
      }}
    >
      {name.slice(0, 1)}
    </span>
  )
}
