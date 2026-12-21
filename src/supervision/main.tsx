import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Supervision from './App'
import './supervision.css'

createRoot(document.getElementById('root')!).render(<StrictMode><Supervision /></StrictMode>)
