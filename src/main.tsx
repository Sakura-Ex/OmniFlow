import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'reactflow/dist/style.css'
import './index.css'
import App from './App.tsx'

const container = document.getElementById('root')
if (!container) throw new Error('Missing application root element')
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
