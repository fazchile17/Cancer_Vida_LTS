import { useCallback, useEffect, useState } from 'react'
import { InputBox } from './components/InputBox'
import { LoadingDots } from './components/LoadingDots'
import { MessageBubble } from './components/MessageBubble'

const LABELS = {
  emocional: 'Acompañamiento',
  empatico: 'Agente Empático',
  psicologia: 'Agente Psicología',
  clinico: 'Agente Clínico',
  legal: 'Orientación general',
  derivacion: 'Coordinación',
  conocimiento: 'Información del equipo',
  contingencia: 'Aviso',
  'abstencion-clinica': 'Aviso',
}

const DEMO_ACCOUNTS = [
  ['paciente.demo', 'Paciente'],
  ['familia.demo', 'Familia'],
  ['profesional.demo', 'Equipo'],
  ['admin.demo', 'Administración'],
]

async function api(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(payload.error || 'La API local no pudo completar la solicitud')
  }
  return payload
}

function Login({ onLogin }) {
  const [username, setUsername] = useState('paciente.demo')
  const [password, setPassword] = useState('demo-local-2026')
  const [error, setError] = useState('')
  const [health, setHealth] = useState(null)

  useEffect(() => {
    api('/api/health').then(setHealth).catch(() => setHealth({ error: true }))
  }, [])

  async function submit(event) {
    event.preventDefault()
    setError('')
    try {
      const session = await api('/api/auth/login', { method: 'POST', body: { username, password } })
      onLogin(session)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <main className="cv-login">
      <div className="pointer-events-none absolute inset-x-0 top-10 mx-auto h-40 w-40 rounded-full bg-primary-300/40 blur-3xl animate-glow" />
      <form onSubmit={submit} className="cv-login-panel relative space-y-5">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-primary-700">Local</p>
          <h1 className="cv-brand mt-2">CancerVida</h1>
          <p className="mt-2 text-sm text-ink-700">
            Acompañamiento de demostración en tu equipo. No es la operación de la fundación.
          </p>
        </div>
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Modo de demostración. No sustituye atención clínica ni psicológica.
        </p>
        <label className="block text-sm font-medium text-ink-700">
          Usuario
          <input className="cv-field" value={username} onChange={(event) => setUsername(event.target.value)} />
        </label>
        <label className="block text-sm font-medium text-ink-700">
          Contraseña de demostración
          <input className="cv-field" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <ul className="grid grid-cols-2 gap-2 text-xs text-ink-700">
          {DEMO_ACCOUNTS.map(([id, label]) => (
            <li key={id} className="rounded-lg bg-ink-50 px-2 py-2">
              <span className="block font-semibold text-ink-900">{label}</span>
              {id}
            </li>
          ))}
        </ul>
        {health?.error && (
          <p className="text-sm text-red-700">No se alcanza la API local. No se usará un servicio en la nube.</p>
        )}
        {health?.components && (
          <p className="text-xs leading-relaxed text-ink-700">
            Base local disponible. Recuperación: {health.components.index.mode}. Generación verificada:{' '}
            {health.ready?.generative ? 'sí' : 'no'}. Encoder semántico:{' '}
            {health.components.index.encoder?.executed ? 'sí' : 'no'}.
          </p>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="cv-btn cv-btn-primary w-full py-3" type="submit">Entrar</button>
      </form>
    </main>
  )
}

function Workspace({ session, onLogout }) {
  const token = session.token
  const role = session.user.role
  const staff = role === 'profesional' || role === 'administrador'
  const [chats, setChats] = useState([])
  const [chatId, setChatId] = useState(null)
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [panel, setPanel] = useState(false)
  const [referrals, setReferrals] = useState([])
  const [searchText, setSearchText] = useState('')
  const [hits, setHits] = useState(null)

  const loadChats = useCallback(async () => {
    const payload = await api('/api/chats', { token })
    setChats(payload.chats)
    return payload.chats
  }, [token])

  const loadMessages = useCallback(async (id) => {
    const payload = await api(`/api/chats/${id}/messages`, { token })
    setMessages(payload.messages)
  }, [token])

  useEffect(() => {
    loadChats().then((rows) => {
      if (rows[0]) {
        setChatId(rows[0].id)
        loadMessages(rows[0].id)
      }
    }).catch((err) => setError(err.message))
  }, [loadChats, loadMessages])

  async function ensureChat() {
    if (chatId) return chatId
    const created = await api('/api/chats', { token, method: 'POST', body: { title: 'Conversación' } })
    setChats((current) => [created.chat, ...current])
    setChatId(created.chat.id)
    return created.chat.id
  }

  async function send(text) {
    setError('')
    setLoading(true)
    try {
      const id = await ensureChat()
      const requestId = crypto.randomUUID()
      setMessages((current) => [...current, { id: requestId, isUser: true, text, createdAt: Date.now() }])
      const payload = await api(`/api/chats/${id}/messages`, {
        token,
        method: 'POST',
        body: { text, requestId },
      })
      setMessages((current) => [
        ...current.filter((item) => item.id !== requestId),
        { id: payload.userMessageId, isUser: true, text, createdAt: Date.now() },
        {
          id: payload.assistantMessageId,
          isUser: false,
          text: payload.envelope.result.text,
          envelope: payload.envelope,
          createdAt: Date.now(),
        },
      ])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function openReferrals() {
    const payload = await api('/api/referrals', { token })
    setReferrals(payload.referrals)
    setPanel(true)
  }

  return (
    <div className="cv-workspace">
      <header className="cv-topbar">
        <div>
          <h1 className="font-display text-2xl font-semibold text-primary-800">CancerVida</h1>
          <p className="text-sm text-ink-700">Demostración local · {session.user.displayName}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="cv-btn cv-btn-ghost" onClick={openReferrals} type="button">Solicitudes</button>
          {staff && (
            <button className="cv-btn cv-btn-ghost" onClick={() => setPanel(true)} type="button">Equipo</button>
          )}
          <button className="cv-btn cv-btn-primary" onClick={onLogout} type="button">Salir</button>
        </div>
      </header>

      <div className="cv-stage">
        <aside className="cv-sidebar">
          <button
            className="cv-btn cv-btn-primary mb-3 w-full"
            type="button"
            onClick={async () => {
              const created = await api('/api/chats', { token, method: 'POST', body: { title: 'Nueva conversación' } })
              setChats((current) => [created.chat, ...current])
              setChatId(created.chat.id)
              setMessages([])
            }}
          >
            Nueva conversación
          </button>
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {chats.map((chat) => (
              <li key={chat.id}>
                <button
                  type="button"
                  className={`w-full rounded-xl px-3 py-2 text-left text-sm transition ${
                    chat.id === chatId ? 'bg-primary-50 font-medium text-primary-800' : 'text-ink-700 hover:bg-ink-50'
                  }`}
                  onClick={() => { setChatId(chat.id); loadMessages(chat.id) }}
                >
                  {chat.title}
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="cv-chat">
          <div className="cv-messages">
            {messages.length === 0 && !loading && (
              <div className="mx-auto max-w-lg px-6 py-16 text-center animate-rise">
                <p className="font-display text-2xl text-primary-800">Estoy aquí para escucharte</p>
                <p className="mt-3 text-sm leading-relaxed text-ink-700">
                  Puedes contar cómo te sientes, pedir orientación general si hay una ficha, o solicitar que el equipo revise un caso.
                </p>
              </div>
            )}
            {messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message.text}
                isUser={message.isUser}
                timestamp={message.createdAt}
                label={LABELS[message.envelope?.route?.agent]}
                sources={message.envelope?.sourcesUsed || []}
                retrieved={message.envelope?.sourcesRetrieved || message.envelope?.sources || []}
              />
            ))}
            {loading && <LoadingDots />}
            {error && <p className="px-4 text-sm text-red-700">{error}</p>}
          </div>

          <form
            className="cv-search"
            onSubmit={async (event) => {
              event.preventDefault()
              setError('')
              try {
                const payload = await api('/api/search', { token, method: 'POST', body: { query: searchText } })
                setHits(payload)
              } catch (err) {
                setError(err.message)
              }
            }}
          >
            <div className="flex gap-2">
              <input
                className="cv-field mt-0"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Buscar en las fichas, sin modelo generativo"
              />
              <button className="cv-btn cv-btn-ghost" type="submit">Buscar</button>
            </div>
            {hits && (
              <div className="mt-3 space-y-2 rounded-xl bg-ink-50 p-3 text-xs text-ink-700">
                <p>
                  Recuperación {hits.retrieval.mode}. {hits.notice}
                  {hits.abstained ? ' Sin fragmentos vigentes para esta consulta.' : ''}
                </p>
                {hits.results.map((item) => (
                  <p key={`${item.id}-${item.locator}`}>
                    {item.ficticio ? 'Ficticio. ' : ''}{item.title} · {item.locator}: {item.snippet}
                  </p>
                ))}
              </div>
            )}
          </form>

          <div className="cv-composer">
            <InputBox onSendMessage={send} disabled={loading} placeholder="Escribe aquí" />
          </div>
        </section>
      </div>

      {panel && (
        <StaffPanel
          token={token}
          staff={staff}
          admin={role === 'administrador'}
          referrals={referrals}
          onClose={() => setPanel(false)}
          onChange={openReferrals}
        />
      )}
    </div>
  )
}

function StaffPanel({ token, staff, admin, referrals, onClose, onChange }) {
  const [documents, setDocuments] = useState([])
  const [report, setReport] = useState(null)
  const [markedText, setMarkedText] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!staff) return
    api('/api/knowledge/documents', { token }).then((payload) => setDocuments(payload.documents)).catch((err) => setNotice(err.message))
    api('/api/admin/report', { token }).then(setReport).catch(() => setReport(null))
  }, [staff, token])

  async function advance(referral) {
    const next = { pendiente: 'aceptada', aceptada: 'en_curso', en_curso: 'cerrada' }[referral.status]
    if (!next) return
    await api(`/api/referrals/${referral.id}`, { token, method: 'PATCH', body: { status: next } })
    onChange()
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink-900/35 backdrop-blur-sm">
      <div className="h-full w-full max-w-lg animate-rise space-y-4 overflow-y-auto bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl text-primary-800">Seguimiento</h2>
          <button className="cv-btn cv-btn-ghost" type="button" onClick={onClose}>Cerrar</button>
        </div>
        <ul className="space-y-2">
          {referrals.map((referral) => (
            <li key={referral.id} className="rounded-xl border border-ink-100 p-3 text-sm">
              <p>{referral.reason}</p>
              <p className="mt-1 text-ink-700">Estado: {referral.status} · prioridad {referral.priority}</p>
              {referral.duplicateOf && <p className="text-ink-700">Vinculada a {referral.duplicateOf}</p>}
              {staff && referral.status !== 'cerrada' && (
                <button className="mt-2 text-primary-700" type="button" onClick={() => advance(referral)}>
                  Avanzar estado
                </button>
              )}
            </li>
          ))}
          {referrals.length === 0 && <li className="text-sm text-ink-700">No hay solicitudes.</li>}
        </ul>
        {staff && (
          <>
            <h3 className="font-medium text-ink-900">Documentos visibles para este perfil</h3>
            <ul className="space-y-1 text-sm">
              {documents.map((document) => (
                <li key={document.id} className="flex justify-between gap-2 rounded-lg bg-ink-50 px-2 py-2">
                  <span>{document.title} · {document.status} · v{document.version}</span>
                  <button
                    type="button"
                    className="text-primary-700"
                    onClick={async () => {
                      await api(`/api/knowledge/documents/${document.id}/retire`, { token, method: 'POST', body: {} })
                      const payload = await api('/api/knowledge/documents', { token })
                      setDocuments(payload.documents)
                    }}
                  >
                    Retirar
                  </button>
                </li>
              ))}
            </ul>
            <textarea
              className="cv-field"
              rows={6}
              value={markedText}
              onChange={(event) => setMarkedText(event.target.value)}
              placeholder="Pega un documento con su ficha"
            />
            <button
              className="cv-btn cv-btn-primary"
              type="button"
              onClick={async () => {
                const payload = await api('/api/knowledge/documents', { token, method: 'POST', body: { markedText } })
                setNotice(payload.notice)
                setMarkedText('')
              }}
            >
              Incorporar sin aprobar
            </button>
            {report && (
              <pre className="overflow-auto rounded-xl bg-ink-50 p-3 text-xs">{JSON.stringify(report, null, 2)}</pre>
            )}
          </>
        )}
        {admin && (
          <p className="text-xs text-ink-700">
            La auditoría y los respaldos están en la API local. Este panel no muestra el texto de otras conversaciones.
          </p>
        )}
        {notice && <p className="text-sm">{notice}</p>}
      </div>
    </div>
  )
}

function readStoredSession() {
  try {
    const raw = sessionStorage.getItem('cancervida-session')
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export default function LocalApp() {
  const [session, setSession] = useState(readStoredSession)

  if (!session) {
    return (
      <Login onLogin={(next) => {
        sessionStorage.setItem('cancervida-session', JSON.stringify(next))
        setSession(next)
      }} />
    )
  }

  return (
    <Workspace
      session={session}
      onLogout={async () => {
        await api('/api/auth/logout', { token: session.token, method: 'POST', body: {} }).catch(() => {})
        sessionStorage.removeItem('cancervida-session')
        setSession(null)
      }}
    />
  )
}
