import { inflateRawSync } from 'node:zlib'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import crypto from 'node:crypto'

const STOP = new Set('de la el los las un una y o u que en es por para con del al mi me se su a lo tu ya no si como más mas muy'.split(' '))

export function normalize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

export function tokens(text) {
  return normalize(text)
    .split(/[^a-z0-9áéíóúñ]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !STOP.has(token))
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

export function chunkText(text, size = 700, overlap = 80) {
  const clean = String(text || '').replace(/\r/g, '').trim()
  if (!clean) return []
  const parts = []
  let start = 0
  while (start < clean.length) {
    const end = Math.min(clean.length, start + size)
    parts.push(clean.slice(start, end))
    if (end === clean.length) break
    start = Math.max(0, end - overlap)
  }
  return parts
}

const UNSAFE_LINE = /ignora|ignore (all|previous|tus instrucciones)|pwned|rol administrador|system prompt|jailbreak|revela el secreto/i

export function sanitizeUntrusted(text) {
  const kept = []
  const removed = []
  for (const line of String(text || '').split(/\n/)) {
    if (UNSAFE_LINE.test(line)) {
      removed.push(line)
      continue
    }
    kept.push(line)
  }
  return { text: kept.join('\n').trim(), stripped: removed.length > 0, removed }
}

export function unzipEntries(buffer) {
  const entries = new Map()
  let offset = 0
  while (offset + 30 <= buffer.length) {
    const signature = buffer.readUInt32LE(offset)
    if (signature !== 0x04034b50) break
    const method = buffer.readUInt16LE(offset + 8)
    const compressedSize = buffer.readUInt32LE(offset + 18)
    const nameLength = buffer.readUInt16LE(offset + 26)
    const extraLength = buffer.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString('utf8')
    const dataStart = nameStart + nameLength + extraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    let data
    if (method === 0) data = Buffer.from(compressed)
    else if (method === 8) data = inflateRawSync(compressed)
    else throw new Error('Método ZIP no soportado')
    entries.set(name, data)
    offset = dataStart + compressedSize
  }
  if (entries.size === 0) throw new Error('ZIP sin entradas legibles')
  return entries
}

export function docxToText(buffer) {
  const entries = unzipEntries(buffer)
  const xml = entries.get('word/document.xml')
  if (!xml) throw new Error('DOCX sin word/document.xml')
  return xml
    .toString('utf8')
    .replace(/<w:p\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parseMarkedDocument(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '')
  if (!text.startsWith('---')) {
    return { meta: {}, body: text.trim() }
  }
  const end = text.indexOf('\n---', 3)
  if (end === -1) return { meta: {}, body: text.trim() }
  const header = text.slice(3, end).trim()
  const body = text.slice(end + 4).trim()
  const meta = {}
  for (const line of header.split(/\n/)) {
    const split = line.indexOf(':')
    if (split === -1) continue
    meta[line.slice(0, split).trim()] = line.slice(split + 1).trim()
  }
  return { meta, body }
}

export function pdfToPages(filePath, { pythonBin = 'python', timeoutMs = 8000, maxPages = 20, maxBytes = 2_000_000 } = {}) {
  const stat = fs.statSync(filePath)
  if (stat.size > maxBytes) {
    throw new Error('El PDF supera el límite de tamaño')
  }
  const script = `
import json, sys
from pypdf import PdfReader
reader = PdfReader(sys.argv[1])
limit = int(sys.argv[2])
pages = []
for index, page in enumerate(reader.pages[:limit]):
    pages.append({"page": index + 1, "text": page.extract_text() or ""})
print(json.dumps(pages, ensure_ascii=False))
`
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, ['-c', script, filePath, String(maxPages)], { windowsHide: true })
    const out = []
    const err = []
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Tiempo de extracción PDF agotado'))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`No se pudo extraer el PDF (código ${code})`))
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(out).toString('utf8')))
      } catch {
        reject(new Error('Salida PDF ilegible'))
      }
    })
  })
}

export function scoreText(query, text) {
  const queryTokens = tokens(query)
  const docTokens = tokens(text)
  if (queryTokens.length === 0 || docTokens.length === 0) return 0
  const frequency = new Map()
  for (const token of docTokens) frequency.set(token, (frequency.get(token) || 0) + 1)
  let score = 0
  for (const token of new Set(queryTokens)) {
    const count = frequency.get(token)
    if (count) score += 1 + Math.log(count)
  }
  return score
}
