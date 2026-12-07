import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router'

import {
  HistoryTint,
  HomeTint,
  LiveTint,
  SettingsTint,
  VoicesTint,
  Volume2,
} from '@/components/icons'
import { ThemeMenu } from '@/components/theme-menu'
import { MiniPlayer } from '@/components/mini-player'
import { downloadOutput } from '@/lib/api'
import { usePlayer } from '@/lib/player'
import { health } from '@/lib/api'
import { cn } from '@/lib/utils'

type Tone = 'idle' | 'busy' | 'loading' | 'down'

const TONE_TEXT: Record<Tone, string> = {
  idle: '就绪',
  busy: '正在说',
  loading: '准备中',
  down: '未连接',
}

function StatusDot() {
  const [tone, setTone] = useState<Tone>('loading')

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const state = await health()
        if (!alive) return
        if (state.engine === 'down') setTone('down')
        else if (state.busy) setTone('busy')
        else if (!state.loaded) setTone('loading')
        else setTone('idle')
      } catch {
        if (alive) setTone('down')
      }
    }
    void tick()
    const timer = setInterval(tick, 6000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  if (tone === 'idle') return null
  return (
    <span className="inline-flex items-center gap-1.5 text-[0.72rem] text-muted-foreground" aria-live="polite">
      <span
        className={cn(
          'size-1.5 rounded-full',
          tone === 'busy' && 'animate-breathe bg-seal',
          tone === 'loading' && 'bg-warn',
          tone === 'down' && 'bg-destructive',
        )}
      />
      {TONE_TEXT[tone]}
    </span>
  )
}

const TABS = [
  { to: '/', label: '创作', icon: HomeTint, exact: true },
  { to: '/live', label: '实时', icon: LiveTint, exact: false },
  { to: '/voices', label: '声音', icon: VoicesTint, exact: false },
  { to: '/history', label: '历史', icon: HistoryTint, exact: false },
]

export function AppShell() {
  const { current, close } = usePlayer()
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="safe-top sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="content-width relative flex items-center justify-between gap-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Volume2 className="size-4" />
            </span>
            <span className="text-[0.95rem] font-semibold tracking-tight">声音工坊</span>
            <StatusDot />
          </div>

          <nav className="absolute left-1/2 hidden -translate-x-1/2 gap-1 sm:flex">
            {TABS.map(({ to, label, icon: Icon, exact }) => (
              <NavLink
                key={to}
                to={to}
                end={exact}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-colors',
                    isActive ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon className={cn('size-4', !isActive && 'opacity-80')} />
                    {label}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            <ThemeMenu />
            <NavLink
              to="/settings"
              aria-label="设置"
              className={({ isActive }) =>
                cn(
                  'grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                  isActive && 'bg-accent text-foreground',
                )
              }
            >
              <SettingsTint className="size-[18px]" />
            </NavLink>
          </div>
        </div>
      </header>

      <main className={cn('content-width flex-1 py-5', 'pb-44 sm:pb-36')}>
        <Outlet />
      </main>

      {current ? (
        <MiniPlayer
          src={current.url}
          timestamp={current.at}
          onClose={close}
          onDownload={() => {
            if (current.id) void downloadOutput(current.id, current.format, `breeze-${current.id}`)
          }}
        />
      ) : null}

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t bg-background pb-[env(safe-area-inset-bottom)] sm:hidden">
        <div className="content-width grid grid-cols-4">
          {TABS.map(({ to, label, icon: Icon, exact }) => (
            <NavLink
              key={to}
              to={to}
              end={exact}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center gap-1 py-1.5 text-[0.7rem] transition-colors',
                  isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className={cn('relative grid h-8 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-accent')}>
                    <Icon className="size-5" />
                  </span>
                  <span className={cn(isActive && 'font-medium')}>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
