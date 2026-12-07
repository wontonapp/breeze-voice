import * as React from 'react'

import { cn } from '@/lib/utils'

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(function Textarea(
  { className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-28 w-full rounded-lg border border-input bg-card px-4 py-3 text-base leading-7 outline-none placeholder:text-muted-foreground  disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
})

export { Textarea }
