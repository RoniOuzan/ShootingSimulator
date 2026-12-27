import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { openSettingsFromAddress } from './share/settingsLink.ts'
import { SOLVES_HERE } from './solver/solver.ts'

await openSettingsFromAddress()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Keeps the whole app on the phone, so it also opens without internet
if (SOLVES_HERE && import.meta.env.PROD) navigator.serviceWorker?.register('sw.js')
