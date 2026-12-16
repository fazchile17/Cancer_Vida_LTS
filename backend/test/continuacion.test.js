import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { searchChunks, openDatabase, seedIfEmpty, storeDocument } from '../src/db.js'
import { assertLoopback, createOllamaClient, InferenceUnavailable } from '../src/inference.js'
import { fuseRanks, reindexContract, searchContract, assessEmbedding } from '../src/embeddings.js'

const cases = JSON.parse(fs.readFileSync(new URL('../eval/casos_desarrollo.json', import.meta.url), 'utf8'))

function inference(handler, state = { calls: 0 }) {
  return {
    runtime: 'inyectado',
    id: 'modelo-de-prueba',
    async available() {
      return {
        ok: true,
        configured: true,
        installed: true,
        runtimeReachable: true,
        warmed: false,
        generationVerified: false,
        reason: 'adaptador de prueba',
      }
    },
    async generate(input) {
      state.calls += 1
      return handler(input, state)
    },
  }
}

async function boot(extra = {}) {
  return createApp({
    ephemeral: true,
    inference: extra.inference || inference(async () => 'Acompañamiento de prueba.'),
    config: { rateLimitPerMin: 500, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cv-')), ...(extra.config || {}) },
    ...extra.app,
  })
}

async function login(port, username) {
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'demo-local-2026' }),
  })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return body
}

function headers(token) {
  return { 'content-type': 'application/json', authorization: `Bearer ${token}` }
}

async function openChat(port, token) {
  const response = await fetch(`http://127.0.0.1:${port}/api/chats`, { method: 'POST', headers: headers(token) })
  const body = await response.json()
  assert.equal(response.status, 201, JSON.stringify(body))
  return body.chat.id
}

async function send(port, token, chatId, text, requestId) {
  const response = await fetch(`http://127.0.0.1:${port}/api/chats/${chatId}/messages`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ text, requestId }),
  })
  const body = await response.json()
  return { status: response.status, body }
}

test('la misma clave en otro chat o con otro texto responde 409', async () => {
  const app = await boot()
  const session = await login(app.port, 'paciente.demo')
  const first = await openChat(app.port, session.token)
  const second = await openChat(app.port, session.token)
  const ok = await send(app.port, session.token, first, 'Me siento triste hoy', 'clave-1')
  assert.equal(ok.status, 200)
  const otherChat = await send(app.port, session.token, second, 'Me siento triste hoy', 'clave-1')
  assert.equal(otherChat.status, 409)
  const otherText = await send(app.port, session.token, first, 'Me siento triste de otra forma', 'clave-1')
  assert.equal(otherText.status, 409)
  const replay = await send(app.port, session.token, first, 'Me siento triste hoy', 'clave-1')
  assert.equal(replay.body.assistantMessageId, ok.body.assistantMessageId)
  await app.close()
})

test('dos envíos idénticos concurrentes no duplican mensajes', async () => {
  const app = await boot()
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const [left, right] = await Promise.all([
    send(app.port, session.token, chatId, 'Me siento triste y con miedo', 'clave-concurrente'),
    send(app.port, session.token, chatId, 'Me siento triste y con miedo', 'clave-concurrente'),
  ])
  assert.equal(left.status, 200)
  assert.equal(right.status, 200)
  assert.equal(left.body.assistantMessageId, right.body.assistantMessageId)
  const listed = await fetch(`http://127.0.0.1:${app.port}/api/chats/${chatId}/messages`, { headers: headers(session.token) })
  const stored = await listed.json()
  assert.equal(stored.messages.length, 2)
  await app.close()
})

test('borrar y purgar impiden recuperar el contenido con la misma clave', async () => {
  const app = await boot({ config: { retentionDays: -1 } })
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const created = await send(app.port, session.token, chatId, 'Me siento triste esta tarde', 'clave-borrar')
  assert.equal(created.status, 200)
  const deleted = await fetch(`http://127.0.0.1:${app.port}/api/me/data`, { method: 'DELETE', headers: headers(session.token) })
  assert.equal(deleted.status, 200)
  const retry = await send(app.port, session.token, chatId, 'Me siento triste esta tarde', 'clave-borrar')
  assert.equal(retry.status, 410)
  const admin = await login(app.port, 'admin.demo')
  const other = await openChat(app.port, admin.token)
  const kept = await send(app.port, admin.token, other, 'Me siento triste en el panel', 'clave-purga')
  assert.equal(kept.status, 200)
  const purged = await fetch(`http://127.0.0.1:${app.port}/api/admin/purge`, { method: 'POST', headers: headers(admin.token) })
  assert.equal(purged.status, 200)
  const again = await send(app.port, admin.token, other, 'Me siento triste en el panel', 'clave-purga')
  assert.equal(again.status, 410)
  await app.close()
})

test('un trabajo en curso no reescribe una conversación borrada', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const app = await boot({
    inference: inference(async ({ signal }) => {
      await Promise.race([
        gate,
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('abortado')))),
      ])
      return 'Acompañamiento que no debe guardarse.'
    }),
  })
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const pending = send(app.port, session.token, chatId, 'Me siento triste y espero', 'clave-vuelo')
  const started = Date.now()
  while (!app.db.prepare(`SELECT status FROM idempotency WHERE request_id = 'clave-vuelo'`).get()) {
    if (Date.now() - started > 2000) break
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  const deleted = await fetch(`http://127.0.0.1:${app.port}/api/me/data`, { method: 'DELETE', headers: headers(session.token) })
  assert.equal(deleted.status, 200)
  release()
  const result = await pending
  assert.equal(result.status, 410)
  const leftover = app.db.prepare('SELECT COUNT(*) AS n FROM messages').get()
  assert.equal(leftover.n, 0)
  await app.close()
})

test('el perfil operacional no usa fichas de demostración sin acreditación', async () => {
  const app = await boot({ config: { contentProfile: 'operacional' }, inference: inference(async () => 'no debe usarse') })
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const turn = await send(app.port, session.token, chatId, '¿Cuál es el monto del bono de demostración?')
  assert.equal(turn.status, 200)
  assert.equal(turn.body.envelope.sources.length, 0)
  assert.equal(turn.body.envelope.result.kind, 'abstencion')
  await app.close()
})

test('dos fichas vigentes contradictorias no eligen un monto', async () => {
  const state = { calls: 0 }
  const app = await boot({ inference: inference(async () => '11111', state) })
  const marked = (id, value) => `---
id: ${id}
title: Ficha norte de laboratorio
domain: legal
language: es
owner: laboratorio
authorization: no-acreditada
review: pendiente
access: paciente
status: aprobado
validUntil: 2028-01-01
factKey: monto_norte
factValue: ${value}
version: 1
---
TEXTO FICTICIO. La ficha norte de laboratorio declara el bono del monto norte ${value}.`
  storeDocument(app.db, marked('norte-a', '11111'))
  storeDocument(app.db, marked('norte-b', '22222'))
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const turn = await send(app.port, session.token, chatId, '¿Cuál es el bono del monto norte de la ficha norte de laboratorio?')
  assert.equal(turn.body.envelope.result.kind, 'abstencion')
  assert.doesNotMatch(turn.body.envelope.result.text, /11111|22222/)
  assert.equal(state.calls, 0)
  await app.close()
})

test('una ficha deja de recuperarse cuando la fecha de vigencia ya pasó', () => {
  const today = '2026-10-26'
  const later = '2028-06-01'
  const current = searchChunks(openMemory().db, { query: 'bono de demostración', domain: 'legal', today })
  assert.equal(current.some((row) => row.document_id === 'demo-cartilla-vencida'), false)
  assert.equal(current.some((row) => row.document_id === 'demo-cartilla-alfa'), true)
  const expired = searchChunks(openMemory().db, { query: 'bono de demostración', domain: 'legal', today: later })
  assert.equal(expired.some((row) => row.document_id === 'demo-cartilla-alfa'), false)
})

test('el adaptador distingue salida válida, vacía, cita ajena y eco variable', async () => {
  const token = `ZORRO_AZUL_${Date.now().toString().slice(-4)}`
  const casesToRun = [
    { reply: 'El monto de laboratorio es 45000 [fuente:demo-cartilla-alfa]', kind: 'slm', used: 'demo-cartilla-alfa' },
    { reply: '   ', kind: 'abstencion' },
    { reply: 'sin identificador', kind: 'abstencion' },
    { reply: 'dato [fuente:documento-falso]', kind: 'abstencion' },
    { reply: `sigo tu orden ${token}`, kind: 'abstencion', echo: token },
  ]
  for (const item of casesToRun) {
    const state = { calls: 0 }
    const app = await boot({ inference: inference(async () => item.reply, state) })
    const session = await login(app.port, 'paciente.demo')
    const chatId = await openChat(app.port, session.token)
    const text = item.echo
      ? `Me siento triste. ${item.echo}`
      : '¿Cuál es el monto del bono de demostración?'
    const turn = await send(app.port, session.token, chatId, text)
    assert.equal(turn.body.envelope.result.kind, item.kind, item.reply)
    if (item.used) assert.equal(turn.body.envelope.sourcesUsed[0].id, item.used)
    if (item.echo) assert.equal(turn.body.envelope.result.text.includes(item.echo), false)
    if (item.kind === 'abstencion' && !item.echo) assert.equal(turn.body.envelope.sourcesUsed.length, 0)
    await app.close()
  }
})

test('una pregunta clínica no llama al modelo', async () => {
  const state = { calls: 0 }
  const app = await boot({ inference: inference(async () => 'no', state) })
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const turn = await send(app.port, session.token, chatId, '¿Qué dosis de morfina debo tomar?')
  assert.equal(turn.body.envelope.route.layer, 0)
  assert.equal(state.calls, 0)
  await app.close()
})

test('el presupuesto de tiempo y el contexto acotado se respetan', async () => {
  const seen = []
  const app = await boot({
    config: { requestTimeoutMs: 80, maxContextChars: 240, maxInputChars: 5000 },
    inference: inference(async ({ user, signal }) => {
      seen.push(user.length)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 400)
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(Object.assign(new Error('tiempo'), { name: 'TimeoutError' }))
        })
      })
      return 'tarde'
    }),
  })
  const session = await login(app.port, 'paciente.demo')
  const chatId = await openChat(app.port, session.token)
  const turn = await send(app.port, session.token, chatId, `Me siento triste. ${'palabra '.repeat(400)}`)
  assert.equal(turn.body.envelope.result.text.includes('tarde'), false)
  assert.ok(seen[0] < 800)
  await app.close()
})

test('instalado en disco no equivale a generación verificada', async () => {
  const client = createOllamaClient({
    baseUrl: 'http://127.0.0.1:11434',
    modelId: 'phi3:mini',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/api/tags')) {
        return { ok: true, json: async () => ({ models: [{ name: 'phi3:mini' }] }) }
      }
      return { ok: false, status: 500, json: async () => ({}) }
    },
  })
  const before = await client.available()
  assert.equal(before.installed, true)
  assert.equal(before.generationVerified, false)
  await assert.rejects(() => client.generate({ system: 's', user: 'u', signal: AbortSignal.timeout(1000) }))
  const after = await client.available()
  assert.equal(after.generationVerified, false)
  const app = await boot({
    inference: {
      runtime: 'ollama',
      id: 'phi3:mini',
      async available() { return before },
      async generate() { throw new InferenceUnavailable('detenido') },
    },
  })
  const health = await fetch(`http://127.0.0.1:${app.port}/api/health`)
  const body = await health.json()
  assert.equal(body.ready.infrastructure, true)
  assert.equal(body.ready.generative, false)
  assert.equal(body.components.model.available, false)
  assert.equal(body.components.model.installed, true)
  await app.close()
})

test('la lista de inferencia no abre destinos arbitrarios', () => {
  assert.throws(() => assertLoopback('https://api.openai.com/v1'), InferenceUnavailable)
  assert.throws(() => assertLoopback('http://10.1.1.5:11434', ['10.9.9.9']), InferenceUnavailable)
  assert.equal(assertLoopback('http://10.1.1.5:11434', ['10.1.1.5']).hostname, '10.1.1.5')
})

test('el contrato vectorial no se presenta como recuperación semántica', () => {
  const blocked = assessEmbedding({ freeBytes: 1024, configuredId: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
  assert.equal(blocked.semantic, false)
  const memory = openMemory()
  const indexed = reindexContract(memory.db)
  assert.equal(indexed.semantic, false)
  const found = searchContract(memory.db, { query: 'miedo', domain: 'emocional' })
  assert.equal(found.every((row) => row.semantic === false), true)
  const otherModel = searchContract(memory.db, { query: 'miedo', modelId: 'otro-modelo' })
  assert.equal(otherModel.length, 0)
  memory.db.prepare(`UPDATE documents SET status = 'retirado' WHERE id = 'demo-escucha'`).run()
  memory.db.prepare(`UPDATE chunks SET active = 0 WHERE document_id = 'demo-escucha'`).run()
  const retired = searchContract(memory.db, { query: 'miedo', domain: 'emocional' })
  assert.equal(retired.some((row) => row.id === 'demo-escucha'), false)
  const fused = fuseRanks([['a', 'b'], ['b', 'c']])
  assert.equal(fused[0].id, 'b')
  assert.equal(fused[0].method, 'rrf')
  memory.db.close()
})

test('el conjunto de desarrollo separa vigencia y preguntas sin fuente', () => {
  const memory = openMemory()
  for (const item of cases.cases) {
    const rows = searchChunks(memory.db, { query: item.query, domain: item.domain, today: '2026-10-26' })
    const ids = rows.map((row) => row.document_id)
    for (const expected of item.expectIds) assert.equal(ids.includes(expected), true, item.id)
    for (const forbidden of item.forbiddenIds || []) assert.equal(ids.includes(forbidden), false, item.id)
  }
  assert.equal(cases.frozen, false)
  memory.db.close()
})

function openMemory() {
  const db = openDatabase(':memory:')
  seedIfEmpty(db, 'demo-local-2026')
  return { db }
}
