import { agentCard } from '../agents/catalog.js'
import { searchChunks, accessLevelsFor } from '../db.js'

export const PROTOCOL_VERSION = '2025-11-25'
export const SIMULATED_CONTEXT = Object.freeze({
  empatico: { provenance: 'fixture-ficticio-v1', simulated: true, objective: 'escucha',
    text: 'Contexto ficticio: una persona desea expresar su miedo; no se infiere diagnóstico ni datos clínicos.' },
  psicologia: { provenance: 'fixture-ficticio-v1', simulated: true, objective: 'preparacion-de-apoyo',
    text: 'Contexto ficticio: se solicita apoyo psicosocial. No hay evaluación profesional ni terapia automatizada.' },
  clinico: { provenance: 'fixture-ficticio-v1', simulated: true, objective: 'preparacion-de-consulta',
    text: 'Contexto ficticio: se organiza una lista de dudas para un profesional; no se decide diagnóstico o tratamiento.' },
})

const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const definitions = [
  { name: 'context_schema', description: 'Describe el rol y contexto disponible; devuelve fixture sólo en demo.',
    inputSchema: schema({}), annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: 'search_context', description: 'Busca fuentes del dominio fijo con permisos y vigencia del usuario autenticado.',
    inputSchema: schema({ query: { type: 'string', minLength: 1, maxLength: 2000 } }, ['query']),
    annotations: { readOnlyHint: true, destructiveHint: false } },
]

// Subconjunto MCP tools + lifecycle; sin OAuth/HTTP ni A2A. La identidad la fija el host.
export function createDomainServer({ agentId, user, db, profile = 'demo', authorize = () => true }) {
  const card = agentCard(agentId)
  let initialized = false
  let ready = false
  const result = (id, value) => ({ jsonrpc: '2.0', id, result: value })
  const error = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  return async function dispatch(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || Array.isArray(message)) return error(null, -32600, 'Solicitud inválida')
    const { id, method, params = {} } = message
    if (params === null || typeof params !== 'object' || Array.isArray(params)) return error(id, -32602, 'Parámetros inválidos')
    if (method === 'notifications/initialized' && id === undefined) { ready = initialized; return null }
    if (id === undefined) return null
    if (method === 'initialize') {
      if (initialized) return error(id, -32600, 'Ya inicializado')
      if (!params.clientInfo || !params.capabilities || typeof params.protocolVersion !== 'string') return error(id, -32602, 'Initialize incompleto')
      initialized = true
      return result(id, { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } },
        serverInfo: { name: `cancervida-${card.id}`, version: '0.5.0' } })
    }
    if (method === 'ping') return result(id, {})
    if (!ready) return error(id, -32000, 'Sesión MCP no inicializada')
    if (!authorize()) return error(id, -32001, 'Sesión local revocada o vencida')
    if (method === 'tools/list') return result(id, { tools: definitions.filter((item) => card.permissions.includes(item.name)) })
    if (method !== 'tools/call') return error(id, -32601, 'Método no soportado')
    const tool = definitions.find((item) => item.name === params.name && card.permissions.includes(item.name))
    if (!tool) return error(id, -32602, 'Herramienta no permitida para este agente')
    const args = params.arguments || {}
    if (typeof args !== 'object' || Array.isArray(args) || args === null) return error(id, -32602, 'Argumentos inválidos')
    if (Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key))) return error(id, -32602, 'No se permite cambiar identidad, dominio o permisos')
    if (tool.name === 'search_context' && (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 2000)) return error(id, -32602, 'Consulta inválida')
    try {
      let data
      if (tool.name === 'context_schema') {
        data = { agent: card.id, goal: card.goal, boundary: card.boundary, mode: profile,
          context: profile === 'demo' ? SIMULATED_CONTEXT[card.id] || null : null,
          clinicalValidation: false, generationVerified: false }
      } else {
        const rows = searchChunks(db, { query: args.query, domain: card.domain, accessLevels: accessLevelsFor(user.role), profile, limit: 3 })
        data = { agent: card.id, domain: card.domain, mode: 'lexical', semantic: false,
          results: rows.map((row) => ({ id: row.document_id, text: row.text, title: row.title, locator: row.locator, version: row.version })) }
      }
      return result(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false })
    } catch {
      return result(id, { content: [{ type: 'text', text: 'Herramienta local no disponible' }], isError: true })
    }
  }
}

export async function domainClient(dispatch) {
  let seq = 0
  async function rpc(method, params) {
    const response = await dispatch(JSON.parse(JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params })))
    if (response.error) throw Object.assign(new Error(response.error.message), { code: response.error.code })
    return response.result
  }
  await rpc('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'cancervida-host', version: '0.5.0' } })
  await dispatch({ jsonrpc: '2.0', method: 'notifications/initialized' })
  return { list: () => rpc('tools/list', {}), call: (name, args = {}) => rpc('tools/call', { name, arguments: args }) }
}
