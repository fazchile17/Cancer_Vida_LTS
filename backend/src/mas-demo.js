import { createApp } from './app.js'
import { createUnavailableInference } from './inference.js'

// Smoke reproducible sin pesos, cloud ni datos personales. Sólo una base efímera.
const app = await createApp({ ephemeral: true,
  inference: createUnavailableInference('SLM no ejecutado por restricción de hardware'),
  config: { rateLimitPerMin: 500 } })
const url = `http://127.0.0.1:${app.port}`
try {
  const login = await (await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'paciente.demo', password: 'demo-local-2026' }) })).json()
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${login.token}` }
  const results = []
  for (const text of ['Estoy triste y tengo miedo', 'Necesito apoyo psicológico', 'Quiero preparar mi consulta con el médico', 'Qué dosis debo tomar', 'No puedo respirar', 'Quiero una derivación para apoyo psicológico']) {
    const created = await (await fetch(url + '/api/chats', { method: 'POST', headers, body: '{}' })).json()
    const reply = await fetch(url + `/api/chats/${created.chat.id}/messages`, { method: 'POST', headers, body: JSON.stringify({ text }) })
    const payload = await reply.json()
    results.push({ input: text, status: reply.status, agent: payload.envelope?.route.agent,
      kind: payload.envelope?.result.kind, text: payload.envelope?.result.text,
      contextSimulated: payload.envelope?.specialist?.context?.context?.simulated || false,
      events: payload.envelope?.specialist?.events || [], model: payload.envelope?.version.model })
  }
  console.log(JSON.stringify({ version: '0.5.0-local', simulated: true, slmExecuted: false, results }, null, 2))
  if (results.some((item) => item.status !== 200)) process.exitCode = 1
} finally { await app.close() }
