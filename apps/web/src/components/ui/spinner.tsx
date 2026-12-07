import { LoaderCircle } from '@/components/icons'
import { cn } from '@/lib/utils'

function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cn('size-4 animate-spin', className)} aria-hidden />
}

export { Spinner }
