import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { assessEmbedding, encoderCapacity } from './embeddings.js'
import { APP_VERSION, readConfig } from './config.js'

const freeBytes = os.freemem()
const config = readConfig(process.env)
let diskFree = null
try {
  const script = `Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'" | Select-Object -ExpandProperty FreeSpace`
  diskFree = Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim())
} catch {
  diskFree = null
}

const encoder = encoderCapacity({ freeBytes })
const report = {
  version: APP_VERSION,
  node: process.versions.node,
  freeRamBytes: freeBytes,
  freeDiskBytes: diskFree,
  inference: config.inferenceMode,
  modelId: config.modelId || null,
  ollamaUrl: config.ollamaUrl,
  slmLoaded: false,
  embedding: assessEmbedding({ freeBytes, configuredId: config.embeddingId }),
  encoder,
  download: false,
  slm: 'no ejecutado',
  semanticRetrieval: 'no ejecutada',
  reason: 'no se descarga ni se carga un SLM; el encoder tampoco se carga si no hay margen',
  laterCommand: 'SLM, en otro equipo y con licencia aceptada: ollama pull phi3:mini. Encoder, solo si free RAM >= 1.2 GB: no instalar varios modelos; usar Xenova/paraphrase-multilingual-MiniLM-L12-v2 cuantizado q8, Apache-2.0, y npm run index:local.',
}

console.log(JSON.stringify(report, null, 2))
if (!encoder.allowed || !config.modelId) process.exitCode = 2
