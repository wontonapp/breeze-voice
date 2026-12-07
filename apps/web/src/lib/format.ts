export function relativeTime(epochMs: number, now = Date.now()): string {
  const seconds = Math.round((now - epochMs) / 1000)
  if (seconds < 45) return '刚刚'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(epochMs).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function duration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  const m = Math.floor(whole / 60)
  const s = whole % 60
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} 秒`
}

export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function recordingName(prefix = '我的声音'): string {
  const stamp = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, '')
  return `${prefix}-${stamp}`.replace(/[^A-Za-z0-9_-]/g, '').replace(/-{2,}/g, '-').slice(0, 64)
}
