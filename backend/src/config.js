import fs from 'node:fs'

/**
 * Configuración del perfil local. Un valor ausente no activa servicios cloud.
 */
export const SERVER_CANARY = 'CANARIO_SERVIDOR_7F3A'
export const APP_VERSION = '0.6.0-local'

export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return
  const text = fs.readFileSync(filePath, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
    const index = trimmed.indexOf('=')
    const key = trimmed.slice(0, index).trim()
    let value = trimmed.slice(index + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) process.env[key] = value
  }
}

export function readConfig(env = process.env) {
  const port = Number(env.CANCERVIDA_PORT || 8787)
  const modelId = env.CANCERVIDA_MODEL_ID || env.OLLAMA_MODEL || ''
  const defaultTimeout = modelId ? 180000 : 20000
  return {
    host: env.CANCERVIDA_HOST || '127.0.0.1',
    port: Number.isFinite(port) ? port : 8787,
    dbPath: env.CANCERVIDA_DB_PATH || 'backend/data/cancervida.sqlite',
    dataDir: env.CANCERVIDA_DATA_DIR || 'backend/data',
    demoPassword: env.CANCERVIDA_DEMO_PASSWORD || 'demo-local-2026',
    inferenceMode: env.CANCERVIDA_INFERENCE || 'ollama',
    ollamaUrl: env.CANCERVIDA_OLLAMA_URL || env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    modelId,
    allowRemoteInference: env.CANCERVIDA_ALLOW_REMOTE_INFERENCE === '1',
    requestTimeoutMs: Number(env.CANCERVIDA_REQUEST_TIMEOUT_MS || env.OLLAMA_TIMEOUT || defaultTimeout),
    ollamaTemperature: Number(env.CANCERVIDA_OLLAMA_TEMPERATURE || env.OLLAMA_TEMPERATURE || 0.3),
    ollamaNumCtx: Number(env.CANCERVIDA_OLLAMA_NUM_CTX || env.OLLAMA_NUM_CTX || 2048),
    ollamaNumPredict: Number(env.CANCERVIDA_OLLAMA_NUM_PREDICT || env.OLLAMA_NUM_PREDICT || 350),
    ollamaThink: String(env.CANCERVIDA_OLLAMA_THINK || env.OLLAMA_THINK || 'false') === 'true',
    maxConcurrent: Number(env.CANCERVIDA_MAX_CONCURRENT || 1),
    maxQueue: Number(env.CANCERVIDA_MAX_QUEUE || 4),
    rateLimitPerMin: Number(env.CANCERVIDA_RATE_LIMIT_PER_MIN || 60),
    maxInputChars: Number(env.CANCERVIDA_MAX_INPUT_CHARS || 2000),
    memoryTurns: Number(env.CANCERVIDA_MEMORY_TURNS || 6),
    retentionDays: Number(env.CANCERVIDA_RETENTION_DAYS || 90),
    pythonBin: env.CANCERVIDA_PYTHON || 'python',
    contentProfile: env.CANCERVIDA_CONTENT_PROFILE === 'operacional' ? 'operacional' : 'demo',
    maxContextChars: Number(env.CANCERVIDA_MAX_CONTEXT_CHARS || 4000),
    inferenceAllowlist: String(env.CANCERVIDA_INFERENCE_ALLOWLIST || '').split(',').map((item) => item.trim()).filter(Boolean),
    embeddingId: env.CANCERVIDA_EMBEDDING_ID || '',
    retrievalMode: ['lexical', 'semantic', 'hybrid', 'auto'].includes(env.CANCERVIDA_RETRIEVAL) ? env.CANCERVIDA_RETRIEVAL : 'auto',
    retrievalLimit: Number(env.CANCERVIDA_RETRIEVAL_K || 3),
    retrievalMinScore: Number(env.CANCERVIDA_RETRIEVAL_MIN_SCORE || 0.2),
  }
}
