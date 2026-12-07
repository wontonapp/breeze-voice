import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

import type { SpeechFormat } from '@breeze/shared'

export interface CurrentTake {
  url: string
  id: string | null
  at: number
  format: SpeechFormat
}

const PlayerContext = createContext<{ current: CurrentTake | null; play: (take: CurrentTake) => void; close: () => void } | null>(
  null,
)

/** The fresh take follows the user across pages until they close it. */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<CurrentTake | null>(null)
  const last = useRef<string | null>(null)

  const play = useCallback((take: CurrentTake) => {
    if (last.current?.startsWith('blob:')) URL.revokeObjectURL(last.current)
    last.current = take.url
    setCurrent(take)
  }, [])

  const close = useCallback(() => setCurrent(null), [])
  const value = useMemo(() => ({ current, play, close }), [current, play, close])
  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
}

export function usePlayer() {
  const value = useContext(PlayerContext)
  if (!value) throw new Error('usePlayer outside PlayerProvider')
  return value
}
