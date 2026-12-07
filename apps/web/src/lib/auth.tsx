import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { apiFetch, setApiKey } from './api'

interface AuthState {
  key: string | null
  ready: boolean
  signIn: (key: string) => Promise<void>
  signOut: () => void
}

const KEY = 'breeze-key'
const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState<string | null>(() => localStorage.getItem(KEY))
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const stored = localStorage.getItem(KEY)
    if (stored) setApiKey(stored)
    setReady(true)
  }, [])

  useEffect(() => {
    const expire = () => {
      setKey(null)
      setApiKey(null)
      localStorage.removeItem(KEY)
    }
    window.addEventListener('breeze:unauthorized', expire)
    return () => window.removeEventListener('breeze:unauthorized', expire)
  }, [])

  const signIn = useCallback(async (next: string) => {
    const trimmed = next.trim()
    if (!trimmed) throw new Error('先填 API key')
    setApiKey(trimmed)
    try {
      await apiFetch('/v1/models')
    } catch (error) {
      setApiKey(null)
      throw error
    }
    localStorage.setItem(KEY, trimmed)
    setKey(trimmed)
  }, [])

  const signOut = useCallback(() => {
    localStorage.removeItem(KEY)
    setApiKey(null)
    setKey(null)
  }, [])

  const value = useMemo(() => ({ key, ready, signIn, signOut }), [key, ready, signIn, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth outside AuthProvider')
  return value
}
