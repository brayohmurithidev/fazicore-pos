import { isLocalMode } from '@/lib/local-mode'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import './index.css'
import App from './App'

// No point retrying in the offline edition: a request to the (absent) server can never succeed.
const queryClient = new QueryClient(isLocalMode ? { defaultOptions: { queries: { retry: false } } } : undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
)
