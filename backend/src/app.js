import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { APP_VERSION, readConfig } from './config.js'
import {
  accessLevelsFor,
  corpusVersion,
  eraseUserContent,
  hashToken,
  openDatabase,
  purgeExpiredContent,
  retireDocument,
  seedIfEmpty,
  storeDocument,
  verifyPassword,
  writeAudit,
  bodyHash,
} from './db.js'
import { createQueue, runCascade } from './cascade.js'
import { assessEmbedding, encoderCapacity, REAL_ENCODER } from './embeddings.js'
import { indexRecord, retrieveForTurn } from './retrieval.js'
import { createOllamaClient, createUnavailableInference } from './inference.js'
import { docxToText, pdfToPages } from './textutil.js'
import { AGENT_CARDS } from './agents/catalog.js'

const TRANSITIONS = {
  pendiente: 'aceptada',
  aceptada: 'en_curso',
  en_curso: 'cerrada',
}

function send(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(payload)
}

function applyCors(req, res) {
  const origin = req.headers.origin || ''
  if (/^http:\/\/(127\.0\.0.1|localhost):\d+$/.test(origin)) {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('access-control-allow-headers', 'content-type, authorization')
    res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,DELETE,OPTIONS')
    res.setHeader('vary', 'origin')
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('El cuerpo supera el límite'), { status: 413 }))
        req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => {
      if (!size) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    demo: Boolean(row.demo),
  }
}

export async function createApp(options = {}) {
  const config = { ...readConfig(), ...options.config }
  const dbPath = options.dbPath || (options.ephemeral ? ':memory:' : config.dbPath)
  const state = { db: openDatabase(dbPath), dbPath }
  seedIfEmpty(state.db, config.demoPassword)
  const inference = options.inference || buildInference(config)
  const embedder = options.embedder || null
  const enqueue = options.enqueue || createQueue({
    maxConcurrent: config.maxConcurrent,
    maxQueue: config.maxQueue,
  })
  const hits = new Map()
  let modelCache = { at: 0, value: { ok: false, reason: 'sin sonda' } }

  async function modelState() {
    if (Date.now() - modelCache.at < 3000) return modelCache.value
    const value = await inference.available()
    modelCache = { at: Date.now(), value }
    return value
  }

  function settings() {
    const schedule = JSON.parse(state.db.prepare(`SELECT value_json FROM settings WHERE key = 'schedule'`).get().value_json)
    const contacts = JSON.parse(state.db.prepare(`SELECT value_json FROM settings WHERE key = 'contacts'`).get().value_json)
    return { schedule, contacts }
  }

  function actor(req) {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    if (!token) return null
    const row = state.db.prepare(`
      SELECT u.* FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(hashToken(token), Date.now())
    return row || null
  }

  function limit(key) {
    const now = Date.now()
    const recent = (hits.get(key) || []).filter((stamp) => now - stamp < 60_000)
    if (recent.length >= config.rateLimitPerMin) return false
    recent.push(now)
    hits.set(key, recent)
    return true
  }

  async function handle(req, res) {
    applyCors(req, res)
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    const url = new URL(req.url, 'http://127.0.0.1')
    try {
      const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)
        ? await readBody(req, 1_200_000)
        : {}
      await route({ req, res, url, body, config, state, inference, embedder, enqueue, actor, limit, settings, modelState })
    } catch (error) {
      const status = error.status || 500
      send(res, status, { error: status === 500 ? 'Error interno del servidor local' : error.message })
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (!res.headersSent) send(res, 500, { error: 'Error interno del servidor local' })
      else res.end()
      console.error(error)
    })
  })

  const listenPort = options.port !== undefined ? options.port : (options.ephemeral ? 0 : config.port)
  const listenHost = options.host || config.host || '127.0.0.1'
  await new Promise((resolve) => server.listen(listenPort, listenHost, resolve))
  const address = server.address()
  return {
    server,
    port: address.port,
    db: state.db,
    embedder,
    state,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      state.db.close()
    },
  }
}

function buildInference(config) {
  if (config.inferenceMode === 'off') {
    return createUnavailableInference('Inferencia desactivada por configuración')
  }
  if (config.allowRemoteInference) {
    return createUnavailableInference('CANCERVIDA_ALLOW_REMOTE_INFERENCE no abre la nube: el perfil local no tiene proveedor remoto')
  }
  return createOllamaClient({
    baseUrl: config.ollamaUrl,
    modelId: config.modelId,
    allowlist: config.inferenceAllowlist,
    probeTimeoutMs: 800,
    temperature: config.ollamaTemperature,
    numCtx: config.ollamaNumCtx,
    numPredict: config.ollamaNumPredict,
    think: config.ollamaThink,
  })
}

async function route(ctx) {
  const { req, res, url } = ctx
  const pathName = url.pathname
  if (req.method === 'GET' && pathName === '/api/health') return health(ctx)
  if (req.method === 'GET' && pathName === '/api/ready') return health(ctx)
  if (req.method === 'POST' && pathName === '/api/auth/login') return login(ctx)
  if (req.method === 'POST' && pathName === '/api/auth/logout') return logout(ctx)
  if (req.method === 'GET' && pathName === '/api/auth/me') return me(ctx)
  if (req.method === 'GET' && pathName === '/api/settings/public') return publicSettings(ctx)

  const user = ctx.actor(req)
  if (!user) return send(res, 401, { error: 'Se requiere sesión local' })
  if (!ctx.limit(user.id)) return send(res, 429, { error: 'Demasiadas solicitudes en un minuto' })

  if (req.method === 'GET' && pathName === '/api/agents') return send(res, 200, {
    agents: AGENT_CARDS, mode: 'deterministic-local', generativeVerified: false,
    note: 'Tarjetas de roles; no se implementa el protocolo A2A de red.',
  })

  if (req.method === 'GET' && pathName === '/api/chats') return listChats(ctx, user)
  if (req.method === 'POST' && pathName === '/api/chats') return createChat(ctx, user)
  let match = pathName.match(/^\/api\/chats\/([^/]+)$/)
  if (req.method === 'GET' && match) return getChat(ctx, user, match[1])
  match = pathName.match(/^\/api\/chats\/([^/]+)\/messages$/)
  if (req.method === 'GET' && match) return listMessages(ctx, user, match[1])
  if (req.method === 'POST' && match) return postMessage(ctx, user, match[1])
  if (req.method === 'GET' && pathName === '/api/referrals') return listReferrals(ctx, user)
  match = pathName.match(/^\/api\/referrals\/([^/]+)$/)
  if (req.method === 'PATCH' && match) return patchReferral(ctx, user, match[1])
  if (req.method === 'POST' && pathName === '/api/search') return searchDocuments(ctx, user)
  if (req.method === 'GET' && pathName === '/api/knowledge/documents') return listDocs(ctx, user)
  if (req.method === 'POST' && pathName === '/api/knowledge/documents') return ingest(ctx, user)
  match = pathName.match(/^\/api\/knowledge\/documents\/([^/]+)$/)
  if (req.method === 'GET' && match) return getDoc(ctx, user, match[1])
  match = pathName.match(/^\/api\/knowledge\/documents\/([^/]+)\/retire$/)
  if (req.method === 'POST' && match) return retire(ctx, user, match[1])
  if (req.method === 'GET' && pathName === '/api/me/export') return exportOwn(ctx, user)
  if (req.method === 'DELETE' && pathName === '/api/me/data') return deleteOwn(ctx, user)
  if (req.method === 'GET' && pathName === '/api/admin/audit') return audit(ctx, user)
  if (req.method === 'GET' && pathName === '/api/admin/report') return report(ctx, user)
  if (req.method === 'POST' && pathName === '/api/admin/backup') return backupDb(ctx, user)
  if (req.method === 'POST' && pathName === '/api/admin/restore') return restoreDb(ctx, user)
  if (req.method === 'POST' && pathName === '/api/admin/purge') return purge(ctx, user)
  if (req.method === 'POST' && pathName === '/api/admin/settings') return updateSettings(ctx, user)
  return send(res, 404, { error: 'Ruta no encontrada' })
}

async function health(ctx) {
  const { res, state } = ctx
  let database = false
  try {
    state.db.prepare('SELECT 1 AS ok').get()
    database = true
  } catch {
    database = false
  }
  const documents = database
    ? state.db.prepare(`SELECT COUNT(*) AS n FROM documents WHERE status != 'retirado'`).get().n
    : 0
  const model = await ctx.modelState()
  const record = database ? indexRecord(state.db) : { status: 'absent', semantic: 0, revision: null, chunk_count: 0 }
  const capacity = encoderCapacity()
  const retrievalMode = database && ctx.config.retrievalMode === 'auto'
    ? (record.status === 'ready' && record.semantic === 1 ? 'semantic' : 'lexical')
    : (ctx.config.retrievalMode === 'auto' ? 'lexical' : ctx.config.retrievalMode)
  const body = {
    status: database ? 'ok' : 'down',
    profile: ctx.config.contentProfile,
    version: APP_VERSION,
    components: {
      frontend: 'externo',
      database: database ? 'up' : 'down',
      index: {
        mode: retrievalMode,
        semantic: retrievalMode === 'semantic' || retrievalMode === 'hybrid',
        documents,
        corpusVersion: database ? corpusVersion(state.db) : null,
        embedding: assessEmbedding({ configuredId: ctx.config.embeddingId }),
        encoder: {
          id: REAL_ENCODER.id,
          revision: REAL_ENCODER.revision,
          available: false,
          executed: false,
          indexStatus: record.status,
          indexRevision: record.revision || null,
          chunks: record.chunk_count || 0,
          reason: capacity.reason,
        },
        slm: model.generationVerified
          ? 'generacion verificada en este proceso'
          : (model.installed ? 'instalado; generacion pendiente de verificar en este proceso' : 'no configurado o no instalado'),
      },
      model: {
        configured: Boolean(model.configured),
        installed: Boolean(model.installed),
        runtimeReachable: Boolean(model.runtimeReachable),
        warmed: Boolean(model.warmed),
        generationVerified: Boolean(model.generationVerified),
        available: Boolean(model.generationVerified),
        runtime: ctx.inference.runtime,
        id: model.installed || model.generationVerified ? ctx.inference.id : null,
        options: ctx.inference.options || null,
        reason: model.reason,
      },
    },
    ready: {
      infrastructure: database,
      retrieval: Boolean(record.semantic === 1 && record.status === 'ready'),
      generative: Boolean(model.generationVerified),
    },
  }
  send(res, database ? 200 : 503, body)
}

function login(ctx) {
  const { req, res, body, state, config } = ctx
  const ip = req.socket.remoteAddress || 'local'
  if (!ctx.limit(`login:${ip}`)) return send(res, 429, { error: 'Demasiados intentos de acceso' })
  const username = String(body.username || '')
  const password = String(body.password || '')
  const user = state.db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (!user || !verifyPassword(password, user.password_hash)) {
    return send(res, 401, { error: 'Usuario o contraseña incorrectos' })
  }
  const token = crypto.randomBytes(32).toString('hex')
  state.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(token),
    user.id,
    Date.now() + 12 * 60 * 60 * 1000
  )
  writeAudit(state.db, { actorId: user.id, action: 'login', outcome: 'ok' })
  send(res, 200, {
    token,
    user: publicUser(user),
    demo: true,
    notice: 'Sesión de demostración local. No es el entorno de producción de la fundación.',
    passwordHintUsed: password === config.demoPassword,
  })
}

function logout(ctx) {
  const header = ctx.req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (token) ctx.state.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
  send(ctx.res, 200, { ok: true })
}

function me(ctx) {
  const user = ctx.actor(ctx.req)
  if (!user) return send(ctx.res, 401, { error: 'Se requiere sesión local' })
  send(ctx.res, 200, { user: publicUser(user), demo: true })
}

function publicSettings(ctx) {
  const { schedule, contacts } = ctx.settings()
  const verified = contacts.filter((item) => item.verified === true)
  send(ctx.res, 200, {
    demo: true,
    schedule,
    verifiedContacts: verified,
    pendingContacts: contacts.length - verified.length,
  })
}

function listChats(ctx, user) {
  const rows = ctx.state.db.prepare(
    'SELECT id, title, created_at FROM chats WHERE user_id = ? ORDER BY created_at DESC'
  ).all(user.id)
  send(ctx.res, 200, { chats: rows })
}

function createChat(ctx, user) {
  const id = crypto.randomUUID()
  const title = String(ctx.body.title || 'Conversación').slice(0, 80)
  ctx.state.db.prepare('INSERT INTO chats (id, user_id, title, created_at) VALUES (?, ?, ?, ?)').run(
    id, user.id, title, Date.now()
  )
  send(ctx.res, 201, { chat: { id, title } })
}

function ownedChat(ctx, user, chatId) {
  return ctx.state.db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(chatId, user.id)
}

function getChat(ctx, user, chatId) {
  const chat = ownedChat(ctx, user, chatId)
  if (!chat) return send(ctx.res, 404, { error: 'Conversación no encontrada' })
  send(ctx.res, 200, { chat: { id: chat.id, title: chat.title, created_at: chat.created_at } })
}

function listMessages(ctx, user, chatId) {
  const chat = ownedChat(ctx, user, chatId)
  if (!chat) return send(ctx.res, 404, { error: 'Conversación no encontrada' })
  const rows = ctx.state.db.prepare(
    'SELECT id, is_user, text, envelope_json, created_at FROM messages WHERE chat_id = ? ORDER BY created_at ASC'
  ).all(chatId)
  send(ctx.res, 200, {
    messages: rows.map((row) => ({
      id: row.id,
      isUser: Boolean(row.is_user),
      text: row.text,
      envelope: row.envelope_json ? JSON.parse(row.envelope_json) : null,
      createdAt: row.created_at,
    })),
  })
}

async function postMessage(ctx, user, chatId) {
  const text = String(ctx.body.text || '').trim()
  if (!text) return send(ctx.res, 400, { error: 'El mensaje está vacío' })
  if (text.length > ctx.config.maxInputChars) {
    return send(ctx.res, 400, { error: 'El mensaje supera el límite' })
  }
  const requestId = String(ctx.body.requestId || crypto.randomUUID())
  const hash = bodyHash(chatId, text)
  const deadline = Date.now() + ctx.config.requestTimeoutMs
  const existing = lookupKey(ctx.state.db, user.id, requestId)
  const chat = ownedChat(ctx, user, chatId)
  if (existing && (existing.status === 'purged' || !chat)) {
    return send(ctx.res, 410, { error: 'Ese identificador corresponde a contenido ya borrado' })
  }
  if (!chat) return send(ctx.res, 404, { error: 'Conversación no encontrada' })
  try {
    if (existing) {
      const replay = await resolveExisting(existing, { chatId: chat.id, hash, deadline, db: ctx.state.db, userId: user.id, requestId })
      if (replay) return send(ctx.res, 200, replay)
    }
    const payload = await ctx.enqueue(() => processMessage(ctx, user, chat, text, requestId, hash, deadline))
    send(ctx.res, 200, payload)
  } catch (error) {
    if (error.code === 'QUEUE_FULL') return send(ctx.res, 429, { error: 'La cola local está llena. Intenta de nuevo.' })
    if (error.status) return send(ctx.res, error.status, { error: error.message })
    throw error
  }
}

function lookupKey(db, userId, requestId) {
  return db.prepare('SELECT * FROM idempotency WHERE user_id = ? AND request_id = ?').get(userId, requestId)
}

async function resolveExisting(row, { chatId, hash, deadline, db, userId, requestId }) {
  if (row.status === 'purged') {
    const error = new Error('Ese identificador corresponde a contenido ya borrado')
    error.status = 410
    throw error
  }
  if (row.chat_id !== chatId || row.body_hash !== hash) {
    const error = new Error('La clave ya se usó con otro contenido')
    error.status = 409
    throw error
  }
  if (row.status === 'done') return JSON.parse(row.response_json)
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const current = lookupKey(db, userId, requestId)
    if (!current) return null
    if (current.status === 'purged') {
      const error = new Error('Ese identificador corresponde a contenido ya borrado')
      error.status = 410
      throw error
    }
    if (current.status === 'done') return JSON.parse(current.response_json)
  }
  const error = new Error('La solicitud idéntica sigue en curso')
  error.status = 409
  throw error
}

async function processMessage(ctx, user, chat, text, requestId, hash, deadline) {
  const existing = lookupKey(ctx.state.db, user.id, requestId)
  if (existing) {
    const replay = await resolveExisting(existing, { chatId: chat.id, hash, deadline, db: ctx.state.db, userId: user.id, requestId })
    if (replay) return replay
  }

  try {
    ctx.state.db.prepare(`
      INSERT INTO idempotency (user_id, request_id, chat_id, body_hash, status, response_json, created_at)
      VALUES (?, ?, ?, ?, 'reserved', '{}', ?)
    `).run(user.id, requestId, chat.id, hash, Date.now())
  } catch (error) {
    if (!/UNIQUE|constraint/i.test(String(error.message))) throw error
    const replay = await resolveExisting(lookupKey(ctx.state.db, user.id, requestId), {
      chatId: chat.id, hash, deadline, db: ctx.state.db, userId: user.id, requestId,
    })
    if (replay) return replay
    const conflict = new Error('La clave ya está en uso')
    conflict.status = 409
    throw conflict
  }

  const epoch = ctx.state.db.prepare('SELECT data_epoch FROM users WHERE id = ?').get(user.id).data_epoch
  try {
    const history = ctx.state.db.prepare(`
      SELECT is_user, text FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(chat.id, ctx.config.memoryTurns).reverse()
    const model = await ctx.modelState()
    const envelope = await runCascade({
      db: ctx.state.db,
      user,
      chatId: chat.id,
      message: text,
      requestId,
      history,
      inference: ctx.inference,
      settings: ctx.settings(),
      modelState: model,
      contentProfile: ctx.config.contentProfile,
      timeoutMs: ctx.config.requestTimeoutMs,
      maxContextChars: ctx.config.maxContextChars,
      deadline,
      retrievalMode: activeRetrievalMode(ctx),
      embedder: ctx.embedder,
    })
    const currentEpoch = ctx.state.db.prepare('SELECT data_epoch FROM users WHERE id = ?').get(user.id)?.data_epoch
    const chatStill = ownedChat(ctx, user, chat.id)
    const reservation = lookupKey(ctx.state.db, user.id, requestId)
    if (!chatStill || currentEpoch !== epoch || !reservation || reservation.status !== 'reserved') {
      if (reservation?.status === 'reserved') {
        ctx.state.db.prepare(`UPDATE idempotency SET status = 'purged', response_json = '{}' WHERE user_id = ? AND request_id = ?`).run(user.id, requestId)
      }
      const error = new Error('La conversación fue borrada antes de guardar la respuesta')
      error.status = 410
      throw error
    }
    const userMessageId = crypto.randomUUID()
    const assistantId = crypto.randomUUID()
    const payload = { requestId, userMessageId, assistantMessageId: assistantId, envelope }
    ctx.state.db.exec('BEGIN IMMEDIATE')
    try {
      ctx.state.db.prepare(`
        INSERT INTO messages (id, chat_id, user_id, is_user, text, envelope_json, created_at)
        VALUES (?, ?, ?, 1, ?, NULL, ?)
      `).run(userMessageId, chat.id, user.id, text, Date.now())
      ctx.state.db.prepare(`
        INSERT INTO messages (id, chat_id, user_id, is_user, text, envelope_json, created_at)
        VALUES (?, ?, ?, 0, ?, ?, ?)
      `).run(assistantId, chat.id, user.id, envelope.result.text, JSON.stringify(envelope), Date.now())
      ctx.state.db.prepare(`
        UPDATE idempotency SET status = 'done', response_json = ? WHERE user_id = ? AND request_id = ? AND status = 'reserved'
      `).run(JSON.stringify(payload), user.id, requestId)
      ctx.state.db.exec('COMMIT')
    } catch (error) {
      ctx.state.db.exec('ROLLBACK')
      throw error
    }
    writeAudit(ctx.state.db, {
      actorId: user.id,
      action: 'mensaje',
      route: String(envelope.route.layer),
      agent: envelope.route.agent,
      requestId,
      sourceIds: (envelope.sourcesUsed || []).map((item) => item.id).join(','),
      versions: `corpus:${envelope.version.corpus};app:${envelope.version.app}`,
      latencyMs: envelope.timings.totalMs,
      outcome: envelope.result.kind,
    })
    return payload
  } catch (error) {
    const reservation = lookupKey(ctx.state.db, user.id, requestId)
    if (reservation?.status === 'reserved') {
      ctx.state.db.prepare('DELETE FROM idempotency WHERE user_id = ? AND request_id = ? AND status = \'reserved\'').run(user.id, requestId)
    }
    throw error
  }
}

function listReferrals(ctx, user) {
  const staff = user.role === 'profesional' || user.role === 'administrador'
  const rows = staff
    ? ctx.state.db.prepare('SELECT * FROM referrals ORDER BY created_at DESC').all()
    : ctx.state.db.prepare('SELECT * FROM referrals WHERE requester_id = ? ORDER BY created_at DESC').all(user.id)
  send(ctx.res, 200, { referrals: rows.map(presentReferral) })
}

function patchReferral(ctx, user, id) {
  if (user.role !== 'profesional' && user.role !== 'administrador') {
    return send(ctx.res, 403, { error: 'Solo el equipo puede actualizar una solicitud' })
  }
  const row = ctx.state.db.prepare('SELECT * FROM referrals WHERE id = ?').get(id)
  if (!row) return send(ctx.res, 404, { error: 'Solicitud no encontrada' })
  const next = String(ctx.body.status || '')
  if (TRANSITIONS[row.status] !== next) {
    return send(ctx.res, 400, { error: `Transición no permitida desde ${row.status}` })
  }
  ctx.state.db.prepare('UPDATE referrals SET status = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), id)
  writeAudit(ctx.state.db, {
    actorId: user.id,
    action: 'derivacion',
    outcome: next,
    requestId: row.request_id,
  })
  send(ctx.res, 200, { referral: presentReferral({ ...row, status: next }) })
}

function presentReferral(row) {
  return {
    id: row.id,
    requesterId: row.requester_id,
    chatId: row.chat_id,
    reason: row.reason,
    priority: row.priority,
    assigneeRole: row.assignee_role,
    status: row.status,
    duplicateOf: row.duplicate_of,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function activeRetrievalMode(ctx) {
  const requested = ctx.config.retrievalMode || 'auto'
  if (requested === 'lexical' || !ctx.embedder) return 'lexical'
  if (requested === 'semantic' || requested === 'hybrid') return requested
  const record = indexRecord(ctx.state.db)
  if (record.status === 'ready' && record.semantic === 1) return 'semantic'
  return 'lexical'
}

async function searchDocuments(ctx, user) {
  const query = String(ctx.body.query || '').trim()
  if (!query) return send(ctx.res, 400, { error: 'La consulta está vacía' })
  if (query.length > ctx.config.maxInputChars) return send(ctx.res, 400, { error: 'La consulta supera el límite' })
  const found = await retrieveForTurn(ctx.state.db, {
    query,
    domain: ctx.body.domain || undefined,
    accessLevels: accessLevelsFor(user.role),
    profile: ctx.config.contentProfile,
    limit: ctx.config.retrievalLimit,
    minScore: ctx.config.retrievalMinScore,
    mode: activeRetrievalMode(ctx),
    embedder: ctx.embedder,
    corpusVersion: corpusVersion(ctx.state.db),
  })
  send(ctx.res, 200, {
    retrieval: { mode: found.mode, semantic: Boolean(found.semantic), reason: found.reason || null },
    abstained: found.rows.length === 0,
    generative: false,
    notice: 'Lista de fragmentos recuperados. No es una redacción de un modelo generativo.',
    results: found.rows.map((row) => ({
      id: row.document_id,
      title: row.title,
      version: row.version,
      locator: row.locator,
      status: row.status,
      authorization: row.authorization,
      ficticio: row.authorization !== 'acreditada',
      score: row.score,
      snippet: String(row.text || '').slice(0, 420),
    })),
  })
}

function listDocs(ctx, user) {
  const levels = accessLevelsFor(user.role)
  const placeholders = levels.map(() => '?').join(',')
  const rows = ctx.state.db.prepare(`
    SELECT id, title, domain, language, owner, authorization, review_status, access_level, version, status, valid_until
    FROM documents WHERE access_level IN (${placeholders}) ORDER BY title
  `).all(...levels)
  send(ctx.res, 200, { documents: rows, retrieval: 'lexical' })
}

function getDoc(ctx, user, id) {
  const levels = accessLevelsFor(user.role)
  const placeholders = levels.map(() => '?').join(',')
  const row = ctx.state.db.prepare(`
    SELECT * FROM documents WHERE id = ? AND access_level IN (${placeholders})
  `).get(id, ...levels)
  if (!row) return send(ctx.res, 404, { error: 'Documento no encontrado' })
  const chunks = ctx.state.db.prepare(
    'SELECT ordinal, section, page, text FROM chunks WHERE document_id = ? AND active = 1 ORDER BY ordinal'
  ).all(id)
  send(ctx.res, 200, {
    document: {
      id: row.id,
      title: row.title,
      version: row.version,
      status: row.status,
      reviewStatus: row.review_status,
      chunks,
    },
  })
}

async function ingest(ctx, user) {
  if (user.role !== 'profesional' && user.role !== 'administrador') {
    return send(ctx.res, 403, { error: 'Solo el equipo puede incorporar documentos' })
  }
  const marked = await materialToMarked(ctx)
  const stored = storeDocument(ctx.state.db, marked)
  writeAudit(ctx.state.db, {
    actorId: user.id,
    action: 'ingesta',
    outcome: stored.status,
    versions: `${stored.id}:${stored.version}`,
  })
  send(ctx.res, 201, { document: stored, approved: false, notice: 'La ingesta no aprueba el contenido.' })
}

async function materialToMarked(ctx) {
  if (ctx.body.markedText) return String(ctx.body.markedText)
  const kind = ctx.body.kind
  const encoded = ctx.body.contentBase64
  if (!kind || !encoded) throw Object.assign(new Error('Falta el documento'), { status: 400 })
  const buffer = Buffer.from(encoded, 'base64')
  if (buffer.length > 1_000_000) throw Object.assign(new Error('Archivo demasiado grande'), { status: 413 })
  let text = ''
  if (kind === 'txt' || kind === 'md') text = buffer.toString('utf8')
  else if (kind === 'docx') text = docxToText(buffer)
  else if (kind === 'pdf') {
    const dir = path.join(ctx.config.dataDir, 'tmp')
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, `${crypto.randomUUID()}.pdf`)
    fs.writeFileSync(filePath, buffer)
    try {
      const pages = await pdfToPages(filePath, { pythonBin: ctx.config.pythonBin, maxPages: 20, maxBytes: 1_000_000 })
      text = pages.map((page) => `## Página ${page.page}\n${page.text}`).join('\n\n')
    } finally {
      fs.rmSync(filePath, { force: true })
    }
  } else {
    throw Object.assign(new Error('Tipo no admitido'), { status: 400 })
  }
  if (!text.trim()) throw Object.assign(new Error('No se obtuvo texto'), { status: 400 })
  const title = String(ctx.body.title || 'Documento importado').replace(/[\r\n]/g, ' ')
  const domain = ['emocional', 'legal', 'institucional'].includes(ctx.body.domain) ? ctx.body.domain : 'institucional'
  const access = ['paciente', 'familia', 'profesional', 'administrador'].includes(ctx.body.access) ? ctx.body.access : 'profesional'
  return `---
id: ${crypto.randomUUID()}
title: ${title}
domain: ${domain}
language: es
owner: ${String(ctx.body.owner || 'laboratorio').replace(/[\r\n]/g, ' ')}
authorization: no-acreditada
review: pendiente
access: ${access}
status: pendiente
version: 1
---
${text.slice(0, 100_000)}
`
}

function retire(ctx, user, id) {
  if (user.role !== 'profesional' && user.role !== 'administrador') {
    return send(ctx.res, 403, { error: 'Solo el equipo puede retirar documentos' })
  }
  const ok = retireDocument(ctx.state.db, id)
  if (!ok) return send(ctx.res, 404, { error: 'Documento no encontrado' })
  writeAudit(ctx.state.db, { actorId: user.id, action: 'retiro', outcome: id })
  send(ctx.res, 200, { retired: id })
}

function exportOwn(ctx, user) {
  const chats = ctx.state.db.prepare('SELECT id, title, created_at FROM chats WHERE user_id = ?').all(user.id)
  const messages = ctx.state.db.prepare('SELECT chat_id, is_user, text, created_at FROM messages WHERE user_id = ?').all(user.id)
  send(ctx.res, 200, { user: publicUser(user), chats, messages })
}

function deleteOwn(ctx, user) {
  eraseUserContent(ctx.state.db, user.id)
  writeAudit(ctx.state.db, { actorId: user.id, action: 'borrado', outcome: 'contenido propio' })
  send(ctx.res, 200, { deleted: true, idempotency: 'purgada', backups: 'las copias ya hechas no se reescriben' })
}

function staff(user, res) {
  if (user.role !== 'profesional' && user.role !== 'administrador') {
    send(res, 403, { error: 'Solo el equipo puede ver esta información' })
    return false
  }
  return true
}

function audit(ctx, user) {
  if (!staff(user, ctx.res)) return
  const rows = ctx.state.db.prepare(`
    SELECT at, actor_id, action, route, agent, request_id, source_ids, versions, latency_ms, outcome, error
    FROM audit ORDER BY at DESC LIMIT 100
  `).all()
  send(ctx.res, 200, { audit: rows })
}

function report(ctx, user) {
  if (!staff(user, ctx.res)) return
  send(ctx.res, 200, {
    referrals: ctx.state.db.prepare('SELECT status, COUNT(*) AS total FROM referrals GROUP BY status').all(),
    documents: ctx.state.db.prepare('SELECT status, COUNT(*) AS total FROM documents GROUP BY status').all(),
    users: ctx.state.db.prepare('SELECT role, COUNT(*) AS total FROM users GROUP BY role').all(),
  })
}

function safeName(name) {
  if (!/^[\w.-]{1,80}$/.test(name || '')) {
    throw Object.assign(new Error('Nombre de archivo no permitido'), { status: 400 })
  }
  return name
}

async function backupDb(ctx, user) {
  if (user.role !== 'administrador') return send(ctx.res, 403, { error: 'Solo administración puede respaldar' })
  if (!ctx.state.dbPath || ctx.state.dbPath === ':memory:') {
    return send(ctx.res, 400, { error: 'Esta base efímera no tiene archivo que respaldar' })
  }
  const name = safeName(ctx.body.name || `respaldo-${Date.now()}.sqlite`)
  const dir = path.join(ctx.config.dataDir, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const dest = path.join(dir, name)
  await backupFile(ctx.state.db, ctx.state.dbPath, dest)
  writeAudit(ctx.state.db, { actorId: user.id, action: 'respaldo', outcome: name })
  send(ctx.res, 200, { backup: name })
}

async function restoreDb(ctx, user) {
  if (user.role !== 'administrador') return send(ctx.res, 403, { error: 'Solo administración puede restaurar' })
  if (!ctx.state.dbPath || ctx.state.dbPath === ':memory:') {
    return send(ctx.res, 400, { error: 'Esta base efímera no se restaura desde archivo' })
  }
  const name = safeName(ctx.body.name)
  const root = path.resolve(ctx.config.dataDir, 'backups')
  const source = path.join(root, name)
  if (path.dirname(source) !== root) {
    return send(ctx.res, 400, { error: 'Ruta de respaldo no permitida' })
  }
  if (!fs.existsSync(source)) return send(ctx.res, 404, { error: 'Respaldo no encontrado' })
  await restoreFile(ctx.state, source, ctx.state.dbPath)
  send(ctx.res, 200, { restored: name })
}

function purge(ctx, user) {
  if (user.role !== 'administrador') return send(ctx.res, 403, { error: 'Solo administración puede purgar' })
  const cutoff = Date.now() - ctx.config.retentionDays * 24 * 60 * 60 * 1000
  const result = purgeExpiredContent(ctx.state.db, cutoff)
  writeAudit(ctx.state.db, { actorId: user.id, action: 'purga', outcome: String(result.deletedMessages) })
  send(ctx.res, 200, {
    ...result,
    retentionDays: ctx.config.retentionDays,
    note: 'La auditoría no guarda el texto. Un respaldo anterior no se borra solo.',
  })
}

function updateSettings(ctx, user) {
  if (user.role !== 'administrador') return send(ctx.res, 403, { error: 'Solo administración cambia la configuración' })
  if (ctx.body.contacts) {
    ctx.state.db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run(JSON.stringify(ctx.body.contacts), 'contacts')
  }
  if (ctx.body.schedule) {
    ctx.state.db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run(JSON.stringify(ctx.body.schedule), 'schedule')
  }
  send(ctx.res, 200, { ok: true })
}

export async function backupFile(db, sourcePath, destPath) {
  const sqlite = await import('node:sqlite')
  if (typeof sqlite.backup === 'function') {
    await sqlite.backup(db, destPath)
    return
  }
  db.exec('PRAGMA wal_checkpoint(FULL)')
  fs.copyFileSync(sourcePath, destPath)
}

export function restoreFile(state, sourcePath, destPath) {
  state.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  state.db.close()
  fs.copyFileSync(sourcePath, destPath)
  for (const suffix of ['-wal', '-shm']) fs.rmSync(destPath + suffix, { force: true })
  state.db = openDatabase(destPath)
}
