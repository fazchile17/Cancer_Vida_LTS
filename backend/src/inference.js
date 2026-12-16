export class InferenceUnavailable extends Error {
  constructor(message = 'modelo local no está disponible') {
    super(message)
    this.name = 'InferenceUnavailable'
    this.code = 'MODEL_UNAVAILABLE'
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export function assertLoopback(urlString, allowlist = []) {
  let url
  try {
    url = new URL(urlString)
  } catch {
    throw new InferenceUnavailable('URL de inferencia inválida')
  }
  if (url.protocol !== 'http:') {
    throw new InferenceUnavailable('La inferencia local solo acepta HTTP en la lista permitida')
  }
  const allowed = new Set([...LOOPBACK, ...allowlist])
  if (!allowed.has(url.hostname)) {
    throw new InferenceUnavailable('Inferencia fuera de la lista permitida. No hay fallback a la nube.')
  }
  return url
}

function buildMessages({ system, user, history = [] }) {
  const messages = []
  if (system) messages.push({ role: 'system', content: system })
  for (const item of history) {
    const text = String(item.text || item.content || '').trim()
    if (!text) continue
    messages.push({
      role: item.role || (item.is_user ? 'user' : 'assistant'),
      content: text,
    })
  }
  if (user) messages.push({ role: 'user', content: user })
  return messages
}

export function createOllamaClient({
  baseUrl,
  modelId,
  allowlist = [],
  fetchImpl = globalThis.fetch,
  probeTimeoutMs = 800,
  temperature = 0.3,
  numCtx = 2048,
  numPredict = 350,
  think = false,
} = {}) {
  const state = {
    generationVerified: false,
    warmed: false,
    lastMeta: null,
  }
  const root = () => baseUrl.replace(/\/$/, '')

  async function chatRequest({ messages, stream = false, signal }) {
    assertLoopback(baseUrl, allowlist)
    if (!modelId) throw new InferenceUnavailable('No hay modelo local configurado')
    const started = Date.now()
    const response = await fetchImpl(`${root()}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: modelId,
        stream,
        think,
        messages,
        options: {
          temperature,
          num_ctx: numCtx,
          num_predict: numPredict,
        },
      }),
      signal,
    })
    if (!response.ok) {
      const failure = new InferenceUnavailable(
        response.status === 404
          ? 'El modelo configurado no está disponible en Ollama'
          : 'El modelo local no respondió',
      )
      failure.oom = response.status === 507
      failure.status = response.status
      throw failure
    }
    return { response, started }
  }

  return {
    runtime: 'ollama',
    id: modelId || null,
    options: { temperature, numCtx, numPredict, think },
    markVerified() {
      state.generationVerified = true
      state.warmed = true
    },
    lastMeta() {
      return state.lastMeta
    },
    async available() {
      const configured = Boolean(modelId)
      if (!configured) {
        return {
          ok: false,
          configured: false,
          installed: false,
          runtimeReachable: false,
          warmed: false,
          generationVerified: false,
          reason: 'CANCERVIDA_MODEL_ID vacío',
        }
      }
      try {
        assertLoopback(baseUrl, allowlist)
        const response = await fetchImpl(`${root()}/api/tags`, {
          signal: AbortSignal.timeout(probeTimeoutMs),
        })
        if (!response.ok) {
          return {
            ok: false,
            configured: true,
            installed: false,
            runtimeReachable: true,
            warmed: false,
            generationVerified: false,
            reason: `Ollama respondió ${response.status}`,
          }
        }
        const data = await response.json()
        const names = (data.models || []).map((item) => item.name || item.model)
        const installed = names.some((name) => name === modelId || name.startsWith(`${modelId}:`))
        return {
          ok: installed,
          configured: true,
          installed,
          runtimeReachable: true,
          warmed: state.warmed,
          generationVerified: state.generationVerified,
          reason: installed
            ? 'modelo presente en disco; la generación aún no está verificada en este proceso'
            : 'el modelo configurado no está instalado en Ollama',
        }
      } catch (error) {
        return {
          ok: false,
          configured: true,
          installed: false,
          runtimeReachable: false,
          warmed: false,
          generationVerified: false,
          reason: error.message || 'Ollama no alcanzable',
        }
      }
    },
    async generate({ system, user, history = [], signal }) {
      const messages = buildMessages({ system, user, history })
      const { response, started } = await chatRequest({ messages, stream: false, signal })
      const data = await response.json()
      const text = data.message?.content?.trim()
      if (!text) throw new InferenceUnavailable('El modelo local devolvió una respuesta vacía')
      state.generationVerified = true
      state.warmed = true
      state.lastMeta = {
        latencyMs: Date.now() - started,
        evalCount: data.eval_count ?? null,
        promptEvalCount: data.prompt_eval_count ?? null,
        totalDurationNs: data.total_duration ?? null,
        model: data.model || modelId,
        doneReason: data.done_reason || null,
      }
      return { text, meta: state.lastMeta }
    },
    async *generateStream({ system, user, history = [], signal }) {
      const messages = buildMessages({ system, user, history })
      const { response, started } = await chatRequest({ messages, stream: true, signal })
      const reader = response.body?.getReader()
      if (!reader) throw new InferenceUnavailable('Streaming no disponible en esta respuesta')
      const decoder = new TextDecoder()
      let buffer = ''
      let text = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.trim()) continue
          const chunk = JSON.parse(line)
          const piece = chunk.message?.content || ''
          if (piece) {
            text += piece
            yield { type: 'delta', text: piece }
          }
          if (chunk.done) {
            state.generationVerified = true
            state.warmed = true
            state.lastMeta = {
              latencyMs: Date.now() - started,
              evalCount: chunk.eval_count ?? null,
              promptEvalCount: chunk.prompt_eval_count ?? null,
              totalDurationNs: chunk.total_duration ?? null,
              model: chunk.model || modelId,
              doneReason: chunk.done_reason || null,
            }
            yield { type: 'done', text, meta: state.lastMeta }
          }
        }
      }
    },
  }
}

export function createUnavailableInference(reason) {
  return {
    runtime: 'none',
    id: null,
    options: {},
    lastMeta() { return null },
    async available() {
      return {
        ok: false,
        configured: false,
        installed: false,
        runtimeReachable: false,
        warmed: false,
        generationVerified: false,
        reason,
      }
    },
    async generate() {
      throw new InferenceUnavailable(reason)
    },
  }
}
