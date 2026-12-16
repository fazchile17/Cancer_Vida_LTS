/**
 * Burbuja de mensaje del chat local.
 */
export function MessageBubble({ message, isUser, timestamp, isError, onRetry, messageId, sources = [], retrieved = [], label }) {
  const usedIds = new Set(sources.map((source) => source.id))
  const extra = retrieved.filter((source) => !usedIds.has(source.id))
  return (
    <div className={`mb-3 flex px-4 ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`message-bubble ${
          isUser ? 'message-user' : 'message-bot'
        } ${isError ? 'border border-red-200 bg-red-50 text-red-800' : ''}`}
      >
        {!isUser && label && (
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-primary-700">{label}</p>
        )}
        <p className={`whitespace-pre-wrap text-sm leading-relaxed ${isError ? 'text-red-700' : ''}`}>
          {message}
        </p>
        {sources.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs opacity-90">
            {sources.map((source) => (
              <li key={`used-${source.id}-${source.locator}`}>
                Usada: {source.title} · versión {source.version} · {source.locator}
              </li>
            ))}
          </ul>
        )}
        {extra.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs opacity-70">
            {extra.map((source) => (
              <li key={`retrieved-${source.id}-${source.locator}`}>
                Recuperada, no usada: {source.title}
              </li>
            ))}
          </ul>
        )}
        {timestamp && (
          <span className={`mt-2 block text-[11px] ${isUser ? 'text-primary-100' : 'text-ink-700/70'}`}>
            {new Date(timestamp).toLocaleTimeString('es-ES', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
        {isError && onRetry && (
          <button
            onClick={() => onRetry(messageId)}
            className="mt-2 text-xs text-red-700 underline hover:text-red-900"
            type="button"
          >
            Reintentar
          </button>
        )}
      </div>
    </div>
  )
}
