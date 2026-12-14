import { useNavigate, useRouteError } from 'react-router'

// Shown instead of the stock "Unexpected Application Error!" page when a screen
// fails to draw. The rest of the app (sidebar, till) stays usable.
export function RouteError() {
  const err = useRouteError()
  const navigate = useNavigate()
  const detail = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return (
    <div className="h-full flex items-center justify-center p-8">
      <div className="max-w-sm text-center">
        <div className="text-lg font-bold text-gray-900 mb-1">This screen could not open</div>
        <p className="text-sm text-gray-500 mb-4">
          Your sales and stock are safe. Go back and try again. If it keeps happening, tell support what you were doing.
        </p>
        {detail && <p className="text-xs text-gray-400 font-mono mb-4 break-words">{detail}</p>}
        <div className="flex gap-2 justify-center">
          <button onClick={() => navigate(-1)} className="px-4 py-2 text-sm font-semibold rounded-lg border border-gray-200 hover:bg-gray-50">Go back</button>
          <button onClick={() => window.location.reload()} className="px-4 py-2 text-sm font-semibold rounded-lg bg-gray-900 text-white">Reload</button>
        </div>
      </div>
    </div>
  )
}
