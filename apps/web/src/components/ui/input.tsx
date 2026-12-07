import * as React from 'react'

import { cn } from '@/lib/utils'

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(function Input(
  { className, type, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-11 w-full rounded-md border border-input bg-card px-3 text-[0.95rem] outline-none placeholder:text-muted-foreground  disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
})

export { Input }
