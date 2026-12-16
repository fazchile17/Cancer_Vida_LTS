import fs from 'node:fs'
import { openDatabase, searchChunks, seedIfEmpty, accessLevelsFor } from './db.js'
import { encoderCapacity } from './embeddings.js'
import { scoreRetrieval } from './retrieval-metrics.js'

const cases = JSON.parse(fs.readFileSync(new URL('../eval/casos_evaluacion_recuperacion.json', import.meta.url), 'utf8'))

export function lexicalReport() {
  const db = openDatabase(':memory:')
  seedIfEmpty(db, 'demo-local-2026')
  const retrieved = {}
  const started = Date.now()
  for (const item of cases.cases) {
    const access = item.access === 'profesional' ? accessLevelsFor('profesional') : ['paciente']
    const rows = searchChunks(db, {
      query: item.query,
      domain: item.domain,
      accessLevels: access,
      limit: cases.k,
      today: '2026-10-26',
    })
    retrieved[item.id] = rows.map((row) => row.document_id)
  }
  db.close()
  return {
    elapsedMs: Date.now() - started,
    ...scoreRetrieval(cases.cases, retrieved, cases.k),
    retrieved,
  }
}

export function buildReport() {
  const gate = encoderCapacity()
  return {
    frozen: cases.frozen,
    definition: 'Recall@k es la proporción de consultas con id esperado que recuperan al menos uno de esos ids en los primeros k. MRR es la media de 1/puesto del primer id esperado, con 0 si falta. El denominador de ambas es solo el número de consultas con id esperado. Las consultas sin respuesta no entran ahí: se cuentan abstenciones y falsos resultados por separado. No es exactitud clínica.',
    lexical: lexicalReport(),
    semantic: {
      executed: false,
      status: 'no ejecutada',
      reason: gate.reason,
      freeBytes: gate.freeBytes,
      requiredBytes: gate.requiredBytes,
    },
    slmLoaded: false,
  }
}

const isMain = process.argv[1] && process.argv[1].replaceAll('\\', '/').endsWith('backend/src/eval-retrieval.js')
if (isMain) console.log(JSON.stringify(buildReport(), null, 2))
