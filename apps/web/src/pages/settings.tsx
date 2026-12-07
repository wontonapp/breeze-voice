import { useEffect, useState } from 'react'

import { Link } from 'react-router'

import { ChevronRight } from '@/components/icons'
import { useAuth } from '@/lib/auth'
import { apiFetch, ApiError, health } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/toast'
import { useTheme, type ThemeChoice } from '@/lib/theme'
import { cn } from '@/lib/utils'

export function SettingsPage() {
  const { key, signIn, signOut } = useAuth()
  const toast = useToast()
  const { theme, setTheme } = useTheme()
  const [draftKey, setDraftKey] = useState('')
  const [state, setState] = useState<{ loaded: boolean; busy: boolean } | null>(null)
  const [releasing, setReleasing] = useState(false)

  useEffect(() => {
    health().then(setState).catch(() => setState(null))
  }, [])

  const saveKey = async () => {
    try {
      await signIn(draftKey)
      setDraftKey('')
      toast.show('已更新')
    } catch {
      toast.show('这串钥匙不对', 'error')
    }
  }

  const release = async () => {
    setReleasing(true)
    try {
      await apiFetch('/v1/system/gpu/unload', { method: 'POST' })
      toast.show('显卡已经让出来了')
      setState(await health().catch(() => null))
    } catch (error) {
      toast.show(
        error instanceof ApiError && error.status === 409 ? '正在退让，稍等一下' : '现在正在说话，稍后再试',
        'error',
      )
    } finally {
      setReleasing(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-lg font-semibold tracking-tight">设置</h1>

      <section className="grid gap-2">
        <h2 className="text-sm font-medium">外观</h2>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {([
            ['system', '跟随系统'],
            ['light', '浅色'],
            ['dark', '深色'],
          ] as [ThemeChoice, string][]).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTheme(value)}
              className={cn(
                'rounded-md py-2 text-xs transition-colors',
                theme === value ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="grid gap-1.5 text-sm leading-6">
        <h2 className="text-sm font-medium">关于</h2>
        <p className="text-muted-foreground">文字变成声音，也能克隆新声音。所有内容都留在这台机器上。</p>
        <Link
          to="/about"
          className="flex items-center justify-between rounded-md border bg-card px-3 py-2.5 text-sm hover:bg-accent"
        >
          关于与许可
          <ChevronRight className="size-4 text-muted-foreground" />
        </Link>
      </section>

      <details className="rounded-lg border bg-card px-4 py-3 text-sm">
        <summary className="font-medium">高级</summary>
        <div className="mt-4 grid gap-5">
          <section className="grid gap-2">
            <h3 className="text-xs text-muted-foreground">接入钥匙</h3>
            <p className="text-xs leading-5 text-muted-foreground">
              别的设备或外部应用接入时要带这串钥匙。地址用这个页面的地址加 <code className="rounded bg-muted px-1">/v1</code>。
            </p>
            <div className="flex gap-2">
              <Input
                value={draftKey}
                onChange={(event) => setDraftKey(event.target.value)}
                placeholder={key ? '换一串钥匙' : '填钥匙'}
                type="password"
                autoComplete="off"
              />
              <Button onClick={() => void saveKey()} disabled={!draftKey.trim()}>
                保存
              </Button>
            </div>
          </section>

          <section className="grid gap-2">
            <h3 className="text-xs text-muted-foreground">显卡</h3>
            <p className="text-xs leading-5 text-muted-foreground">
              {state
                ? state.busy
                  ? '正在说话。让出会打断这一句。'
                  : state.loaded
                    ? '模型正占着显卡，空闲几分钟会自己让出来。'
                    : '模型已经让出来了，下次说话会自动装回去。'
                : '读不到服务状态。'}
            </p>
            <Button variant="outline" onClick={() => void release()} disabled={releasing || !state?.loaded}>
              {releasing ? '正在让出' : '现在就让出显卡'}
            </Button>
          </section>

          <section className="grid gap-2">
            <h3 className="text-xs text-muted-foreground">登录</h3>
            <Button variant="outline" onClick={signOut}>
              退出这串钥匙
            </Button>
          </section>
        </div>
      </details>
    </div>
  )
}
