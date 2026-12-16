import { isCurrent, passesOperationalGate, searchChunks } from './db.js'
import { CONTRACT_EMBEDDER_ID, fuseRanks } from './embeddings.js'
import { sanitizeUntrusted } from './textutil.js'

const cache = new Map()

export function clearRetrievalCache() {
  cache.clear()
}

export function assertVector(vector, spec) {
  if (!Array.isArray(vector) || vector.length !== spec.dim) {
    throw Object.assign(new Error('dimension incompatible'), { code: 'VECTOR_DIM' })
  }
  if (vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw Object.assign(new Error('vector no finito'), { code: 'VECTOR_VALUE' })
  }
  const norm = Math.hypot(...vector) || 0
  if (spec.normalized && Math.abs(norm - 1) > 0.08) {
    throw Object.assign(new Error('vector sin normalizar'), { code: 'VECTOR_NORM' })
  }
  return vector
}

export function indexRecord(db) {
  const row = db.prepare('SELECT * FROM embedding_index WHERE id = 1').get()
  return row || { status: 'absent', semantic: 0, chunk_count: 0 }
}

function clearVector(db, id) {
  db.prepare(`
    UPDATE chunks
    SET embedding_json = NULL, embedding_model = NULL, embedding_revision = NULL,
        embedding_dim = NULL, embedding_quantization = NULL, embedding_normalized = NULL
    WHERE id = ?
  `).run(id)
}

function isRealSemantic(embedder) {
  return Boolean(embedder?.semantic) && embedder.id !== CONTRACT_EMBEDDER_ID && embedder.id !== 'proveedor-inyectado'
}

export async function indexEmbeddings(db, embedder, {
  today = new Date().toISOString().slice(0, 10),
  profile = 'demo',
  maxChars = 2000,
} = {}) {
  if (!embedder?.embed) throw Object.assign(new Error('falta el proveedor de embeddings'), { code: 'ENCODER_MISSING' })
  clearRetrievalCache()
  db.prepare(`
    INSERT INTO embedding_index (id, status, semantic)
    VALUES (1, 'building', 0)
    ON CONFLICT(id) DO UPDATE SET status = 'building', semantic = 0
  `).run()
  let embedded = 0
  let skipped = 0
  try {
    const rows = db.prepare(`
      SELECT c.id, c.text, c.text_hash, c.embedding_json, c.embedding_model, c.embedding_revision,
             c.embedding_dim, c.embedding_source_hash,
             d.status, d.valid_until, d.authorization, d.review_status
      FROM chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE c.active = 1 AND d.status != 'retirado'
    `).all()
    for (const row of rows) {
      const eligible = isCurrent(row, today) && (profile !== 'operacional' || passesOperationalGate(row))
      const safe = sanitizeUntrusted(row.text).text.slice(0, maxChars)
      if (!eligible || !safe) {
        clearVector(db, row.id)
        continue
      }
      const reusable = row.embedding_model === embedder.id
        && row.embedding_revision === embedder.revision
        && row.embedding_dim === embedder.dim
        && row.embedding_source_hash === row.text_hash
        && row.embedding_json
      if (reusable) {
        try {
          assertVector(JSON.parse(row.embedding_json), embedder)
          skipped += 1
          continue
        } catch {
          // el vector guardado no sirve para esta revisión
        }
      }
      const prefixed = `${embedder.documentPrefix || ''}${safe}`
      const [vector] = await embedder.embed([prefixed], { kind: 'document' })
      assertVector(vector, embedder)
      db.prepare(`
        UPDATE chunks
        SET embedding_json = ?, embedding_model = ?, embedding_revision = ?, embedding_dim = ?,
            embedding_quantization = ?, embedding_normalized = ?, embedding_source_hash = ?
        WHERE id = ?
      `).run(
        JSON.stringify(vector),
        embedder.id,
        embedder.revision,
        embedder.dim,
        embedder.quantization || null,
        embedder.normalized ? 1 : 0,
        row.text_hash,
        row.id,
      )
      embedded += 1
    }
    db.prepare(`
      UPDATE chunks
      SET embedding_json = NULL, embedding_model = NULL, embedding_revision = NULL, embedding_dim = NULL
      WHERE active = 0 OR (embedding_model IS NOT NULL AND embedding_model != ?)
    `).run(embedder.id)
    const count = db.prepare(`
      SELECT COUNT(*) AS n FROM chunks WHERE embedding_model = ? AND embedding_json IS NOT NULL
    `).get(embedder.id).n
    const semantic = isRealSemantic(embedder) ? 1 : 0
    db.prepare(`
      UPDATE embedding_index
      SET model_id = ?, revision = ?, digest = ?, dim = ?, pooling = ?, normalized = ?, quantization = ?,
          query_prefix = ?, document_prefix = ?, status = 'ready', built_at = ?, chunk_count = ?, semantic = ?
      WHERE id = 1
    `).run(
      embedder.id,
      embedder.revision,
      embedder.digest || null,
      embedder.dim,
      embedder.pooling || null,
      embedder.normalized ? 1 : 0,
      embedder.quantization || null,
      embedder.queryPrefix || '',
      embedder.documentPrefix || '',
      Date.now(),
      count,
      semantic,
    )
    return { status: 'ready', embedded, skipped, count, semantic: semantic === 1 }
  } catch (error) {
    db.prepare(`UPDATE embedding_index SET status = 'failed', semantic = 0 WHERE id = 1`).run()
    throw error
  }
}

function cosine(left, right) {
  let dot = 0
  for (let index = 0; index < left.length; index += 1) dot += left[index] * (right[index] || 0)
  const leftNorm = Math.hypot(...left) || 1
  const rightNorm = Math.hypot(...right) || 1
  return dot / (leftNorm * rightNorm)
}

function loadCandidates(db, { modelId, accessLevels, domain }) {
  const placeholders = accessLevels.map(() => '?').join(',')
  const domainClause = domain ? 'AND d.domain = ?' : ''
  const params = domain ? [modelId, ...accessLevels, domain] : [modelId, ...accessLevels]
  return db.prepare(`
    SELECT c.id, c.document_id, c.ordinal, c.title, c.section, c.page, c.text, c.text_hash, c.embedding_json,
           d.version, d.status, d.valid_until, d.domain, d.review_status, d.authorization,
           d.fact_key, d.fact_value, d.access_level, d.language, d.owner
    FROM chunks c
    JOIN documents d ON d.id = c.document_id
    WHERE c.active = 1
      AND c.embedding_model = ?
      AND c.embedding_json IS NOT NULL
      AND d.status != 'retirado'
      AND d.access_level IN (${placeholders})
      ${domainClause}
  `).all(...params)
}

export async function searchSimilar(db, {
  query,
  embedder,
  accessLevels = ['paciente'],
  domain,
  profile = 'demo',
  today = new Date().toISOString().slice(0, 10),
  limit = 3,
  minScore = 0,
  corpusVersion = 0,
}) {
  const record = indexRecord(db)
  if (record.status !== 'ready') {
    return { mode: 'indice-incompleto', semantic: false, results: [], reason: record.status || 'absent' }
  }
  if (!embedder || record.model_id !== embedder.id || record.revision !== embedder.revision || record.dim !== embedder.dim) {
    return { mode: 'indice-obsoleto', semantic: false, results: [], reason: 'el indice no corresponde a este encoder' }
  }
  const semantic = record.semantic === 1 && isRealSemantic(embedder)
  const mode = semantic ? 'semantic' : 'vectorial-de-prueba'
  const text = String(query || '').trim()
  if (!text) return { mode, semantic, results: [], abstained: true, reason: 'consulta vacia' }
  const key = [accessLevels.join(','), corpusVersion, record.revision, domain || '*', profile, today, text, limit, minScore].join('|')
  if (cache.has(key)) return { ...cache.get(key), cached: true }
  let vector
  try {
    const clipped = text.slice(0, embedder.maxChars || 500)
    const [embedded] = await embedder.embed([`${embedder.queryPrefix || ''}${clipped}`], { kind: 'query' })
    vector = assertVector(embedded, embedder)
  } catch (error) {
    return { mode: 'lexical', semantic: false, results: [], failed: true, reason: error.message || 'encoder caido' }
  }
  const results = loadCandidates(db, { modelId: embedder.id, accessLevels, domain })
    .map((row) => {
      const safe = sanitizeUntrusted(row.text)
      return { ...row, text: safe.text, removedLines: safe.removed, untrustedStripped: safe.stripped }
    })
    .filter((row) => row.text && isCurrent(row, today))
    .filter((row) => profile !== 'operacional' || passesOperationalGate(row))
    .map((row) => ({
      ...row,
      score: cosine(vector, JSON.parse(row.embedding_json)),
      locator: row.page ? `página ${row.page}` : `sección ${row.section || 'cuerpo'}, fragmento ${row.ordinal}`,
    }))
    .filter((row) => row.score >= minScore)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
  const payload = { mode, semantic, results, abstained: results.length === 0 }
  cache.set(key, payload)
  return payload
}

export async function retrieveForTurn(db, options) {
  const mode = options.mode || 'lexical'
  if (mode === 'lexical' || !options.embedder) {
    const rows = searchChunks(db, options)
    return { mode: 'lexical', semantic: false, rows }
  }
  const similar = await searchSimilar(db, options)
  if (similar.failed || similar.mode === 'indice-incompleto' || similar.mode === 'indice-obsoleto') {
    const rows = searchChunks(db, options)
    return { mode: 'lexical', semantic: false, rows, reason: similar.reason }
  }
  if (mode === 'hybrid' && similar.semantic) {
    const lexical = searchChunks(db, options)
    const fused = fuseRanks([
      similar.results.map((row) => row.document_id),
      lexical.map((row) => row.document_id),
    ]).slice(0, options.limit || 3)
    const byId = new Map()
    for (const row of [...similar.results, ...lexical]) {
      if (!byId.has(row.document_id)) byId.set(row.document_id, row)
    }
    return {
      mode: 'hibrido',
      semantic: true,
      method: 'rrf',
      rows: fused.map((item) => byId.get(item.id)).filter(Boolean),
    }
  }
  return { mode: similar.mode, semantic: similar.semantic, rows: similar.results, reason: similar.reason }
}
