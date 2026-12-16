import { agentCard } from './catalog.js'
import { createDomainServer, domainClient } from '../mcp/domain-server.js'
import { psychologyPolicy } from './psicologia.js'
import { clinicalPolicy } from './clinico.js'

// Separación por rol y contrato. No hay generación ni datos clínicos reales en este modo.
export async function specialistContext({ agentId, user, db, profile }) {
  const client = await domainClient(createDomainServer({ agentId, user, db, profile }))
  const tools = await client.list()
  const response = await client.call('context_schema')
  if (response.isError) throw new Error('Contexto no disponible')
  return { card: agentCard(agentId), context: response.structuredContent,
    protocol: 'MCP 2025-11-25', transport: 'in-process-jsonrpc',
    tools: tools.tools.map((item) => item.name),
    events: [
      { from: 'supervisor', to: agentId, action: 'delegate' },
      { from: agentId, to: `mcp:${agentId}`, action: 'tools/call', tool: 'context_schema' },
      { from: agentId, to: 'supervisor', action: 'complete', status: 'deterministic' },
    ] }
}

export async function runSpecialist({ agentId, user, db, profile, message }) {
  const info = await specialistContext({ agentId, user, db, profile })
  const client = await domainClient(createDomainServer({ agentId, user, db, profile }))
  const response = await client.call('search_context', { query: message })
  if (response.isError) throw new Error('Recuperación especializada no disponible')
  const data = response.structuredContent
  const policy = agentId === 'psicologia' ? psychologyPolicy : clinicalPolicy
  const base = policy.introduce
  const sources = data.results.map((row) => ({ ...row, reviewStatus: 'ver-en-documento' }))
  const explanation = sources.length
    ? sources.map((row) => `Fragmento de ${row.title} (${row.id}, ${row.locator}): ${row.text.slice(0, 350)}`).join('\n')
    : 'No hay material del dominio recuperado para esta consulta; no lo completo con una recomendación clínica o psicológica inventada.'
  return { info, sources, text: `${base}\n${explanation}\n${profile === 'demo' ? 'Demostración determinista con contexto ficticio; no se ejecutó un SLM.' : 'Generación SLM pendiente; contenidos sujetos a revisión profesional.'}` }
}
