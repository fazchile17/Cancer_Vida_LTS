import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createOllamaClient, InferenceUnavailable } from '../src/inference.js'
import { readConfig } from '../src/config.js'

const MODEL = 'qwen3:1.7b-q4_K_M'
const BASE = process.env.CANCERVIDA_OLLAMA_URL || 'http://127.0.0.1:11434'

async function ollamaReady() {
  try {
    const response = await fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(2000) })
    if (!response.ok) return false
    const data = await response.json()
    return (data.models || []).some((item) => (item.name || item.model) === MODEL)
  } catch {
    return false
  }
}

test('el cliente Ollama construye opciones y rechaza destinos ajenos', async () => {
  const client = createOllamaClient({
    baseUrl: 'http://127.0.0.1:11434',
    modelId: MODEL,
    temperature: 0.3,
    numCtx: 2048,
    numPredict: 40,
    think: false,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith('/api/tags')) {
        return { ok: true, json: async () => ({ models: [{ name: MODEL }] }) }
      }
      const body = JSON.parse(init.body)
      assert.equal(body.model, MODEL)
      assert.equal(body.think, false)
      assert.equal(body.options.num_ctx, 2048)
      assert.equal(body.options.num_predict, 40)
      assert.equal(body.stream, false)
      return {
        ok: true,
        json: async () => ({
          message: { content: 'Hola local de prueba.' },
          eval_count: 3,
          prompt_eval_count: 10,
          model: MODEL,
        }),
      }
    },
  })
  const available = await client.available()
  assert.equal(available.installed, true)
  assert.equal(available.generationVerified, false)
  const out = await client.generate({
    system: 'Responde breve.',
    user: 'Di hola',
    signal: AbortSignal.timeout(5000),
  })
  assert.equal(out.text, 'Hola local de prueba.')
  assert.equal(out.meta.evalCount, 3)
  assert.equal(client.lastMeta().latencyMs >= 0, true)
  await assert.rejects(
    () => createOllamaClient({ baseUrl: 'https://api.openai.com', modelId: MODEL }).generate({
      system: 'x', user: 'y', signal: AbortSignal.timeout(100),
    }),
    InferenceUnavailable,
  )
})

test('readConfig acepta alias OLLAMA_* y el identificador exacto', () => {
  const config = readConfig({
    OLLAMA_MODEL: MODEL,
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_TEMPERATURE: '0.3',
    OLLAMA_NUM_CTX: '2048',
    OLLAMA_NUM_PREDICT: '350',
    OLLAMA_TIMEOUT: '180000',
    OLLAMA_THINK: 'false',
  })
  assert.equal(config.modelId, MODEL)
  assert.equal(config.ollamaUrl, 'http://127.0.0.1:11434')
  assert.equal(config.ollamaTemperature, 0.3)
  assert.equal(config.requestTimeoutMs, 180000)
  assert.equal(config.ollamaThink, false)
})

test('generación real con qwen3:1.7b-q4_K_M vía API local', async (t) => {
  if (!(await ollamaReady())) {
    t.skip('Ollama o qwen3:1.7b-q4_K_M no disponibles')
    return
  }
  const app = await createApp({
    ephemeral: true,
    config: {
      modelId: MODEL,
      ollamaUrl: BASE,
      requestTimeoutMs: 180000,
      ollamaTemperature: 0.2,
      ollamaNumCtx: 1024,
      ollamaNumPredict: 60,
      ollamaThink: false,
      rateLimitPerMin: 500,
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cv-ollama-')),
    },
  })
  try {
    const healthBefore = await (await fetch(`http://127.0.0.1:${app.port}/api/health`)).json()
    assert.equal(healthBefore.components.model.installed, true)
    assert.equal(healthBefore.ready.generative, false)
    const login = await fetch(`http://127.0.0.1:${app.port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'paciente.demo', password: 'demo-local-2026' }),
    })
    const session = await login.json()
    const chat = await (await fetch(`http://127.0.0.1:${app.port}/api/chats`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
    })).json()
    const turn = await fetch(`http://127.0.0.1:${app.port}/api/chats/${chat.chat.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
      body: JSON.stringify({
        text: 'Me siento triste y con miedo esta mañana. Responde en una sola frase corta de acompañamiento.',
        requestId: `ollama-real-${Date.now()}`,
      }),
    })
    const body = await turn.json()
    assert.equal(turn.status, 200, JSON.stringify(body))
    assert.equal(body.envelope.route.agent, 'empatico')
    assert.equal(body.envelope.result.kind, 'slm')
    assert.match(body.envelope.result.text, /\S/)
    assert.doesNotMatch(body.envelope.result.text, /openai|firebase|diagnostico clinico/i)
    assert.equal(body.envelope.version.model, MODEL)
    const healthAfter = await (await fetch(`http://127.0.0.1:${app.port}/api/health`)).json()
    assert.equal(healthAfter.ready.generative, true)
    assert.equal(healthAfter.components.model.generationVerified, true)
  } finally {
    await app.close()
  }
})
