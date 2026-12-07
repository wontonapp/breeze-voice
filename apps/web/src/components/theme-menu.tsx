import { useEffect, useRef, useState } from 'react'

import { Moon, Sun } from '@/components/icons'
import { useTheme, type ThemeChoice } from '@/lib/theme'
import { cn } from '@/lib/utils'

const CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

/** One theme control in the same top-right spot on every page. */
export function ThemeMenu() {
  const { theme, resolved, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [open])

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-label="外观"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {resolved === 'dark' ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}
      </button>
      {open ? (
        <div className="absolute right-0 top-10 z-50 grid w-32 gap-0.5 rounded-xl border bg-popover p-1 shadow-lg">
          {CHOICES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              onClick={() => {
                setTheme(choice.value)
                setOpen(false)
              }}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-accent',
                theme === choice.value && 'bg-accent font-medium',
              )}
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
