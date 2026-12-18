import { createRoot } from 'react-dom/client'
import { Logs } from '@/features/logs'

createRoot(document.getElementById('app')!).render(<main className='page'><Logs debug /></main>)
