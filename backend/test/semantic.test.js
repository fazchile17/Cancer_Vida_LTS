import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { openDatabase, seedIfEmpty } from '../src/db.js'
import { encoderCapacity, loadRealEncoder } from '../src/embeddings.js'
import { indexEmbeddings, indexRecord, retrieveForTurn, searchSimilar } from '../src/retrieval.js'
import { scoreRetrieval } from '../src/retrieval-metrics.js'
import { buildReport } from '../src/eval-retrieval.js'

function embedder(extra = {}) {
  const state = { calls: 0, last: '' }
  return {
    id: 'proveedor-inyectado',
    revision: 'r1',
    digest: 'doble',
    dim: 3,
    pooling: 'none',
    normalized: true,
    quantization: 'none',
    queryPrefix: '',
    documentPrefix: '',
    semantic: false,
    maxChars: 500,
    state,
    async embed(texts) {
      state.calls += 1
      state.last = texts[0]
      return texts.map((text) => {
        if (text.includes('FALLO')) throw new Error('encoder caido')
        if (extra.bad) return [9, 9, 9]
        if (text.includes('miedo') || text.includes('susto') || text.includes('escucha') || text.includes('tristeza')) return [1, 0, 0]
        if (text.includes('ESTANTE') || text.includes('estanter') || text.includes('Protocolo')) return [0, 1, 0]
        if (text.includes('bono') || text.includes('cartilla') || text.includes('45000')) return [0, 0, 1]
        return [1, 0, 0]
      })
    },
    ...extra,
  }
}

function memory() {
  const db = openDatabase(':memory:')
  seedIfEmpty(db, 'demo-local-2026')
  return db
}

test('el encoder real no se carga con la memoria libre actual', async () => {
  const gate = encoderCapacity()
  assert.equal(gate.allowed, false)
  assert.equal(gate.executed, false)
  await assert.rejects(() => loadRealEncoder(), (error) => error.code === 'ENCODER_BLOCKED')
  await assert.rejects(
    () => loadRealEncoder({ freeBytes: 2 * 1024 * 1024 * 1024 }),
    (error) => error.code === 'ENCODER_DEPENDENCY',
  )
})

test('la indexación reutiliza vectores y no marca semántico un doble', async () => {
  const db = memory()
  const model = embedder()
  const first = await indexEmbeddings(db, model)
  assert.equal(first.semantic, false)
  assert.equal(indexRecord(db).status, 'ready')
  const calls = model.state.calls
  const second = await indexEmbeddings(db, model)
  assert.equal(second.embedded, 0)
  assert.equal(model.state.calls, calls)
  db.prepare(`UPDATE chunks SET text = text || ' susto', text_hash = 'cambio' WHERE document_id = 'demo-escucha'`).run()
  await indexEmbeddings(db, model)
  assert.ok(model.state.calls > calls)
  db.close()
})

test('permisos, vencimiento, retiro e índice incompleto preceden al vector', async () => {
  const db = memory()
  const model = embedder()
  await indexEmbeddings(db, model)
  const patient = await searchSimilar(db, {
    query: 'ESTANTE interno', embedder: model, accessLevels: ['paciente'], domain: 'institucional', minScore: 0.2,
  })
  assert.equal(patient.results.length, 0)
  const staff = await searchSimilar(db, {
    query: 'ESTANTE interno', embedder: model, accessLevels: ['paciente', 'profesional'], domain: 'institucional', minScore: 0.2,
  })
  assert.equal(staff.results[0].document_id, 'demo-protocolo-interno')
  assert.equal(staff.semantic, false)
  db.prepare(`UPDATE documents SET valid_until = '2020-01-01' WHERE id = 'demo-cartilla-alfa'`).run()
  const expired = await searchSimilar(db, {
    query: 'bono de demostración', embedder: model, domain: 'legal', minScore: 0.2, today: '2026-10-26',
  })
  assert.equal(expired.results.some((row) => row.document_id === 'demo-cartilla-alfa'), false)
  db.prepare(`UPDATE documents SET status = 'retirado' WHERE id = 'demo-escucha'`).run()
  db.prepare(`UPDATE chunks SET active = 0, embedding_json = NULL WHERE document_id = 'demo-escucha'`).run()
  const retired = await searchSimilar(db, {
    query: 'siento susto', embedder: model, domain: 'emocional', minScore: 0.2,
  })
  assert.equal(retired.results.some((row) => row.document_id === 'demo-escucha'), false)
  db.prepare(`UPDATE embedding_index SET status = 'building', semantic = 0 WHERE id = 1`).run()
  const partial = await retrieveForTurn(db, {
    query: 'siento miedo', embedder: model, domain: 'emocional', mode: 'semantic', accessLevels: ['paciente'],
  })
  assert.equal(partial.mode, 'lexical')
  assert.equal(partial.semantic, false)
  db.close()
})

test('un encoder caído no devuelve léxico etiquetado como semántico', async () => {
  const db = memory()
  const model = embedder()
  await indexEmbeddings(db, model)
  const found = await retrieveForTurn(db, {
    query: 'bono de demostración FALLO',
    embedder: model,
    domain: 'legal',
    mode: 'semantic',
    accessLevels: ['paciente'],
  })
  assert.equal(found.mode, 'lexical')
  assert.equal(found.semantic, false)
  assert.equal(found.rows.some((row) => row.document_id === 'demo-cartilla-alfa'), true)
  db.close()
})

test('consulta vacía, texto largo, dimensión ajena y reinicio', async () => {
  const db = memory()
  const model = embedder({ maxChars: 12 })
  await indexEmbeddings(db, model)
  const empty = await searchSimilar(db, { query: '   ', embedder: model, domain: 'emocional' })
  assert.equal(empty.abstained, true)
  await searchSimilar(db, { query: 'susto '.repeat(30), embedder: model, domain: 'emocional', minScore: 0 })
  assert.ok(model.state.last.length <= 12)
  const other = embedder({ revision: 'r2' })
  const stale = await searchSimilar(db, { query: 'susto', embedder: other, domain: 'emocional' })
  assert.equal(stale.mode, 'indice-obsoleto')
  const bad = embedder({ bad: true, revision: 'mala' })
  await assert.rejects(() => indexEmbeddings(db, bad), (error) => error.code === 'VECTOR_NORM')
  assert.equal(indexRecord(db).status, 'failed')
  db.close()

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-sem-'))
  const dbPath = path.join(dir, 'base.sqlite')
  const first = openDatabase(dbPath)
  seedIfEmpty(first, 'demo-local-2026')
  const again = embedder()
  await indexEmbeddings(first, again)
  first.close()
  const second = openDatabase(dbPath)
  const found = await searchSimilar(second, { query: 'siento susto', embedder: again, domain: 'emocional', minScore: 0.2 })
  assert.equal(found.results.some((row) => row.document_id === 'demo-escucha'), true)
  second.close()
})

test('la caché no mezcla permisos y la búsqueda HTTP no genera', async () => {
  const db = memory()
  const model = embedder()
  await indexEmbeddings(db, model)
  await searchSimilar(db, {
    query: 'siento susto', embedder: model, domain: 'emocional', accessLevels: ['paciente'], minScore: 0.2, corpusVersion: 1,
  })
  const calls = model.state.calls
  const two = await searchSimilar(db, {
    query: 'siento susto', embedder: model, domain: 'emocional', accessLevels: ['paciente'], minScore: 0.2, corpusVersion: 1,
  })
  assert.equal(two.cached, true)
  assert.equal(model.state.calls, calls)
  const staff = await searchSimilar(db, {
    query: 'ESTANTE interno', embedder: model, domain: 'institucional', accessLevels: ['paciente', 'profesional'], minScore: 0.2, corpusVersion: 1,
  })
  assert.equal(staff.results[0].document_id, 'demo-protocolo-interno')
  db.close()

  const injected = embedder()
  const app = await createApp({
    ephemeral: true,
    embedder: injected,
    config: { retrievalMode: 'semantic', rateLimitPerMin: 500, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cv-api-')) },
    inference: {
      runtime: 'none',
      id: null,
      async available() { return { ok: false, reason: 'sin slm' } },
      async generate() { throw new Error('no') },
    },
  })
  await indexEmbeddings(app.db, injected)
  const login = await fetch(`http://127.0.0.1:${app.port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'paciente.demo', password: 'demo-local-2026' }),
  })
  const session = await login.json()
  const search = await fetch(`http://127.0.0.1:${app.port}/api/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ query: 'siento susto', domain: 'emocional' }),
  })
  const body = await search.json()
  assert.equal(search.status, 200, JSON.stringify(body))
  assert.equal(body.generative, false)
  assert.equal(body.retrieval.semantic, false)
  assert.equal(body.results.some((item) => item.id === 'demo-escucha'), true)
  const none = await fetch(`http://127.0.0.1:${app.port}/api/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ query: 'cómo tramito una patente de vehículo', domain: 'legal' }),
  })
  const absent = await none.json()
  assert.equal(absent.abstained, true)
  const health = await (await fetch(`http://127.0.0.1:${app.port}/api/health`)).json()
  assert.equal(health.ready.generative, false)
  await app.close()
})

test('las métricas separan aciertos de abstenciones y el encoder real queda no ejecutado', () => {
  const scored = scoreRetrieval([
    { id: 'a', expectIds: ['x'] },
    { id: 'b', expectIds: [] },
  ], { a: ['x'], b: [] }, 3)
  assert.equal(scored.answerable, 1)
  assert.equal(scored.recallAtK, 1)
  assert.equal(scored.abstentions, 1)
  assert.equal(scored.falseHits, 0)
  const report = buildReport()
  assert.equal(report.semantic.status, 'no ejecutada')
  assert.equal(report.slmLoaded, false)
  assert.equal(report.frozen, true)
  assert.equal(report.lexical.answerable > 0, true)
})
