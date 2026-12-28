import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import '@fontsource-variable/inter' // bundled with the app: works offline
import './index.css'
import { applyTheme, savedTheme } from './theme'
applyTheme(savedTheme()) // before the first paint, so the app never flashes the wrong theme
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
