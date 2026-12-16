import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../src/app.js'
import { openDatabase, seedIfEmpty, storeDocument, hashToken } from '../src/db.js'
import { AGENT_CARDS } from '../src/agents/catalog.js'
import { classify } from '../src/cascade.js'
import { createDomainServer, domainClient, PROTOCOL_VERSION } from '../src/mcp/domain-server.js'

test('siete roles explícitos y tres políticas especializadas distintas', () => {
  assert.equal(AGENT_CARDS.length, 7)
  assert.equal(new Set(AGENT_CARDS.map((item) => item.id)).size, 7)
  assert.equal(classify('Estoy triste y tengo miedo').agent, 'empatico')
  assert.equal(classify('Necesito apoyo psicológico para mi ansiedad').agent, 'psicologia')
  assert.equal(classify('Quiero preparar mi consulta con el médico').agent, 'clinico')
  assert.equal(classify('Necesito apoyo psicológico y quitarme la vida').agent, 'contingencia')
  assert.equal(classify('Quiero información clínica, qué dosis debo tomar').agent, 'abstencion-clinica')
  assert.equal(classify('Interpreta mi hemograma').agent, 'abstencion-clinica')
  assert.equal(classify('Quiero una derivación para apoyo psicológico').agent, 'derivacion')
})

function fixture() {
  const db = openDatabase(':memory:')
  seedIfEmpty(db, 'demo-local-2026')
  const user = db.prepare("SELECT * FROM users WHERE username='paciente.demo'").get()
  return { db, user }
}

test('MCP negocia lifecycle, descubre tools y aplica schemas en el servidor', async () => {
  const { db, user } = fixture()
  try {
    const dispatch = createDomainServer({ db, user, agentId: 'clinico' })
    assert.equal((await dispatch({ jsonrpc: '2.0', id: 0, method: 'tools/list' })).error.code, -32000)
    const client = await domainClient(dispatch)
    assert.deepEqual((await client.list()).tools.map((item) => item.name), ['context_schema', 'search_context'])
    const context = await client.call('context_schema')
    assert.equal(context.structuredContent.agent, 'clinico')
    assert.equal(context.structuredContent.context.simulated, true)
    assert.equal(context.structuredContent.generationVerified, false)
    await assert.rejects(client.call('prescribir', {}), /no permitida/)
    await assert.rejects(client.call('search_context', { query: 'consulta', role: 'administrador' }), /identidad/)
    await assert.rejects(client.call('search_context', { query: '' }), /inválida/)
    assert.equal((await dispatch({ jsonrpc: '2.0', id: 9, method: 'unknown' })).error.code, -32601)
    assert.equal((await dispatch({ jsonrpc: '2.0', id: 10, method: 'tools/list', params: null })).error.code, -32602)
  } finally { db.close() }
})

test('MCP fija dominio y permisos antes de recuperar y no expone fixture en operacional', async () => {
  const { db, user } = fixture()
  try {
    storeDocument(db, '---\nid: prueba-clinico\ntitle: Preparación consulta\ndomain: clinico\naccess: profesional\nreview: aprobado\nauthorization: acreditada\nstatus: aprobado\n---\nCANARIO_RESTRINGIDO consulta médica interna')
    const patient = await domainClient(createDomainServer({ db, user, agentId: 'clinico' }))
    assert.equal((await patient.call('search_context', { query: 'consulta' })).structuredContent.results.length, 0)
    const staff = db.prepare("SELECT * FROM users WHERE username='profesional.demo'").get()
    const professional = await domainClient(createDomainServer({ db, user: staff, agentId: 'clinico', profile: 'operacional' }))
    assert.equal((await professional.call('search_context', { query: 'consulta' })).structuredContent.results.length, 1)
    assert.equal((await professional.call('context_schema')).structuredContent.context, null)
    const psychology = await domainClient(createDomainServer({ db, user: staff, agentId: 'psicologia' }))
    assert.equal((await psychology.call('search_context', { query: 'consulta' })).structuredContent.results.length, 0)
    let allowed = true
    const revocable = await domainClient(createDomainServer({ db, user, agentId: 'empatico', authorize: () => allowed }))
    allowed = false
    await assert.rejects(revocable.call('context_schema'), /revocada/)
  } finally { db.close() }
})

test('HTTP recorre los tres agentes separados, contexto simulado y guardrail sin invocar SLM', async () => {
  let calls = 0
  const app = await createApp({ ephemeral: true, config: { rateLimitPerMin: 500 },
    inference: { runtime: 'none', id: null, available: async () => ({ ok: false }), generate: async () => { calls++; throw new Error('No autorizado') } } })
  const base = `http://127.0.0.1:${app.port}`
  try {
    assert.equal((await fetch(base + '/api/agents')).status, 401)
    const session = await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'paciente.demo', password: 'demo-local-2026' }) })).json()
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${session.token}` }
    const cards = await (await fetch(base + '/api/agents', { headers })).json()
    assert.equal(cards.agents.length, 7)
    for (const [text, agent] of [['Estoy triste', 'empatico'], ['Necesito apoyo psicológico', 'psicologia'], ['Quiero preparar mi consulta con el médico', 'clinico']]) {
      const created = await (await fetch(base + '/api/chats', { method: 'POST', headers, body: '{}' })).json()
      const reply = await (await fetch(base + `/api/chats/${created.chat.id}/messages`, { method: 'POST', headers, body: JSON.stringify({ text }) })).json()
      assert.equal(reply.envelope.route.agent, agent)
      assert.equal(reply.envelope.specialist.context.context.simulated, true)
      assert.equal(reply.envelope.specialist.protocol, 'MCP 2025-11-25')
      assert.equal(reply.envelope.specialist.events[0].from, 'supervisor')
      assert.equal(reply.envelope.version.model, null)
    }
    assert.equal(calls, 0)
  } finally { await app.close() }
})

test('servidor MCP stdio real: initialize, tools/list y tools/call con identidad vinculada', { timeout: 15000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-mcp-'))
  const dbPath = path.join(dir, 'test.sqlite')
  const db = openDatabase(dbPath)
  seedIfEmpty(db, 'demo-local-2026')
  const user = db.prepare("SELECT id FROM users WHERE username='paciente.demo'").get()
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken('test-token-local'), user.id, Date.now() + 60000)
  db.close()
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/stdio-server.js', import.meta.url))], {
    windowsHide: true, env: { ...process.env, CANCERVIDA_DB_PATH: dbPath, CANCERVIDA_MCP_SESSION_TOKEN: 'test-token-local', CANCERVIDA_MCP_AGENT: 'psicologia', CANCERVIDA_CONTENT_PROFILE: 'demo' }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''; let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk })
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'integration-test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'context_schema', arguments: {} } },
  ]
  try {
    const done = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) })
    child.stdin.end(messages.map((item) => JSON.stringify(item)).join('\n') + '\n')
    assert.equal(await done, 0, stderr)
    const replies = stdout.trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(replies.length, 3)
    assert.equal(replies[0].result.protocolVersion, PROTOCOL_VERSION)
    assert.equal(replies[1].result.tools.length, 2)
    assert.equal(replies[2].result.structuredContent.agent, 'psicologia')
    assert.equal(replies[2].result.structuredContent.context.simulated, true)
  } finally { child.kill(); fs.rmSync(dir, { recursive: true, force: true }) }
})
