import os from 'node:os'

export const CONTRACT_EMBEDDER_ID = 'doble-de-prueba'

export function assessEmbedding({
  freeBytes = os.freemem(),
  configuredId = '',
  weightsPresent = false,
} = {}) {
  if (!configuredId) {
    return { semantic: false, ok: false, reason: 'CANCERVIDA_EMBEDDING_ID vacío' }
  }
  if (configuredId === CONTRACT_EMBEDDER_ID) {
    return { semantic: false, ok: false, reason: 'el doble de prueba no es un embedding semántico' }
  }
  if (freeBytes < 800 * 1024 * 1024) {
    return { semantic: false, ok: false, reason: 'memoria libre insuficiente para cargar embeddings' }
  }
  if (!weightsPresent) {
    return { semantic: false, ok: false, reason: 'pesos de embeddings no aprovisionados' }
  }
  return { semantic: false, ok: false, reason: 'proveedor real no conectado en este proceso' }
}

export function contractVector(text, dim = 8) {
  const vector = Array.from({ length: dim }, () => 0)
  for (const token of String(text).toLowerCase().split(/[^a-z0-9áéíóúñ]+/i)) {
    if (!token) continue
    const index = [...token].reduce((sum, char) => sum + char.charCodeAt(0), 0) % dim
    vector[index] += 1
  }
  const norm = Math.hypot(...vector) || 1
  return vector.map((value) => value / norm)
}

export function reindexContract(db, { modelId = CONTRACT_EMBEDDER_ID, dim = 8 } = {}) {
  const rows = db.prepare('SELECT id, text FROM chunks WHERE active = 1').all()
  const update = db.prepare(`
    UPDATE chunks SET embedding_json = ?, embedding_model = ?, embedding_dim = ? WHERE id = ?
  `)
  for (const row of rows) {
    update.run(JSON.stringify(contractVector(row.text, dim)), modelId, dim, row.id)
  }
  return { modelId, dim, count: rows.length, semantic: false, mode: 'contrato-vectorial' }
}

export function searchContract(db, {
  query,
  modelId = CONTRACT_EMBEDDER_ID,
  accessLevels = ['paciente'],
  domain,
  limit = 3,
  today = new Date().toISOString().slice(0, 10),
} = {}) {
  const vector = contractVector(query, 8)
  const placeholders = accessLevels.map(() => '?').join(',')
  const rows = db.prepare(`
    SELECT c.document_id, c.embedding_json, d.status, d.valid_until, d.domain
    FROM chunks c
    JOIN documents d ON d.id = c.document_id
    WHERE c.active = 1
      AND d.status != 'retirado'
      AND c.embedding_model = ?
      AND d.access_level IN (${placeholders})
  `).all(modelId, ...accessLevels)
  return rows
    .filter((row) => (!domain || row.domain === domain))
    .filter((row) => row.status !== 'vencido' && (!row.valid_until || row.valid_until >= today))
    .map((row) => ({
      id: row.document_id,
      score: cosine(vector, JSON.parse(row.embedding_json)),
      semantic: false,
      mode: 'contrato-vectorial',
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

export function fuseRanks(lists, { k = 60 } = {}) {
  const scores = new Map()
  for (const list of lists) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) || 0) + 1 / (k + index + 1))
    })
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, score]) => ({ id, score, method: 'rrf' }))
}

function cosine(left, right) {
  let dot = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * (right[index] || 0)
  }
  return dot
}

export const REAL_ENCODER = {
  id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  baseModel: 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
  revision: '2c4055b12046f11709e9df2c122e59ffbdc2f900',
  baseRevision: 'e8f8c211226b894fcb81acc59f3b34ba3efd5f42',
  license: 'Apache-2.0',
  languages: 'multilingual, incluye español',
  dim: 384,
  pooling: 'mean',
  normalized: true,
  quantization: 'q8',
  artifact: 'onnx/model_quantized.onnx',
  artifactBytes: 118308126,
  artifactDigest: '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc',
  maxTokens: 128,
  queryPrefix: '',
  documentPrefix: '',
  minFreeBytes: 1200 * 1024 * 1024,
}

export function encoderCapacity({ freeBytes = os.freemem() } = {}) {
  const allowed = freeBytes >= REAL_ENCODER.minFreeBytes
  return {
    id: REAL_ENCODER.id,
    revision: REAL_ENCODER.revision,
    license: REAL_ENCODER.license,
    artifactBytes: REAL_ENCODER.artifactBytes,
    freeBytes,
    requiredBytes: REAL_ENCODER.minFreeBytes,
    allowed,
    semantic: false,
    executed: false,
    reason: allowed
      ? 'hay margen de memoria; la carga sigue siendo un paso explícito y no ocurre al consultar'
      : 'memoria libre inferior al margen del encoder; no se descarga ni se carga',
  }
}

export async function loadRealEncoder({ freeBytes = os.freemem() } = {}) {
  const gate = encoderCapacity({ freeBytes })
  if (!gate.allowed) {
    const error = new Error(gate.reason)
    error.code = 'ENCODER_BLOCKED'
    return Promise.reject(error)
  }
  const error = new Error('dependencia del encoder no instalada en este proceso')
  error.code = 'ENCODER_DEPENDENCY'
  return Promise.reject(error)
}
