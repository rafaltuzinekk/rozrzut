import '@fontsource-variable/sofia-sans-extra-condensed/wght.css'
import '@fontsource-variable/sofia-sans-semi-condensed/wght.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
