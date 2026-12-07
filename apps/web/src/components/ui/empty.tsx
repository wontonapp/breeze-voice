import type { ReactNode } from 'react'

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center">
      <div className="text-muted-foreground [&_svg]:size-7">{icon}</div>
      <p className="font-medium">{title}</p>
      {children ? <div className="max-w-sm text-sm leading-6 text-muted-foreground">{children}</div> : null}
    </div>
  )
}

export { Empty }
