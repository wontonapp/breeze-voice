import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { registerSW } from 'virtual:pwa-register'

import '@fontsource-variable/geist'
import './styles.css'

import { App } from './App'
import { ToastProvider } from './components/toast'
import { AuthProvider } from './lib/auth'
import { ThemeProvider } from './lib/theme'
import { PlayerProvider } from './lib/player'

registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <PlayerProvider>
            <ToastProvider>
              <App />
            </ToastProvider>
          </PlayerProvider>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
)
