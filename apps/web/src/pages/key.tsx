import { useState } from 'react'

import { KeyRound, Volume2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/lib/auth'

export function KeyPage() {
  const { signIn } = useAuth()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await signIn(value)
    } catch {
      setError('这个 key 不对，或者服务还没起。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="safe-top mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6 pb-16">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground">
          <Volume2 className="size-6" />
        </span>
        <div>
          <h1 className="text-xl font-semibold tracking-tight">声音工坊</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">先填上这台服务的 API key，只需要一次。</p>
        </div>
      </div>
      <div className="grid gap-2">
        <Input
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && void submit()}
          placeholder="API key"
          autoComplete="off"
          autoFocus
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <Button onClick={() => void submit()} disabled={busy || !value.trim()}>
          <KeyRound className="size-4" /> {busy ? '验证中' : '进入'}
        </Button>
      </div>
      <p className="text-center text-xs leading-5 text-muted-foreground">
        key 在部署目录的 <code className="rounded bg-muted px-1">.env</code> 里，变量名 <code className="rounded bg-muted px-1">BREEZE_API_KEYS</code>。
      </p>
    </div>
  )
}
