import readline from 'node:readline'
import path from 'node:path'
import { openDatabase, hashToken } from '../db.js'
import { createDomainServer } from './domain-server.js'

// Sólo para un host local confiable que proporciona token de sesión por entorno, nunca por tool args.
const dbPath = process.env.CANCERVIDA_DB_PATH
const token = process.env.CANCERVIDA_MCP_SESSION_TOKEN
const agentId = process.env.CANCERVIDA_MCP_AGENT
if (!dbPath || !token || !agentId) {
  console.error('Faltan base, agente o token de sesión local para MCP stdio')
  process.exit(2)
}
const db = openDatabase(path.resolve(dbPath))
function principal() {
  return db.prepare('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?').get(hashToken(token), Date.now())
}
const user = principal()
if (!user) { db.close(); console.error('Sesión local inválida'); process.exit(2) }
const dispatch = createDomainServer({ db, user, agentId, profile: process.env.CANCERVIDA_CONTENT_PROFILE === 'operacional' ? 'operacional' : 'demo', authorize: () => Boolean(principal()) })
const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of lines) {
  if (Buffer.byteLength(line) > 32768) { console.error('Mensaje MCP excesivo'); break }
  let response
  try { response = await dispatch(JSON.parse(line)) }
  catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } } }
  if (response) process.stdout.write(JSON.stringify(response) + '\n')
}
db.close()
