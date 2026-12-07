import { Navigate, Route, Routes } from 'react-router'

import { AppShell } from '@/components/shell'
import { useAuth } from '@/lib/auth'
import { HistoryPage } from '@/pages/history'
import { AboutPage } from '@/pages/about'
import { ConvertPage } from '@/pages/convert'
import { HomePage } from '@/pages/home'
import { LivePage } from '@/pages/live'
import { KeyPage } from '@/pages/key'
import { NewVoicePage } from '@/pages/new-voice'
import { SettingsPage } from '@/pages/settings'
import { VoicesPage } from '@/pages/voices'

export function App() {
  const { key, ready } = useAuth()

  if (!ready) return <div className="min-h-dvh" />
  if (!key) return <KeyPage />

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/live" element={<LivePage />} />
        <Route path="/convert" element={<ConvertPage />} />
        <Route path="/voices" element={<VoicesPage />} />
        <Route path="/voices/new" element={<NewVoicePage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
