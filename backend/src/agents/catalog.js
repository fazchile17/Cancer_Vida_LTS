// Roles documentados: perfil, objetivo, creencias/contexto, acciones y límites.
const card = (id, name, goal, domain, boundary, skills) => ({
  id, name, version: '0.5.0', goal, domain, boundary, skills,
  type: 'model-based-reflex', execution: 'deterministic-tools; generative-unverified',
  context: ['sesion-autenticada', 'mensaje-actual', 'historial-del-mismo-chat', 'fuentes-autorizadas'],
  permissions: ['context_schema', 'search_context'],
  mcpPattern: 'P1 Single-domain MCP Server',
  mcpIntegrated: ['empatico', 'psicologia', 'clinico'].includes(id),
  approval: 'definicion-tecnica; revision-profesional-pendiente',
})

export const AGENT_CARDS = Object.freeze([
  card('empatico', 'Agente Empático', 'Escuchar y reconocer emociones sin hacer evaluación psicológica.', 'emocional',
    'No terapia, diagnóstico, prescripción ni promesas de atención humana.', ['escucha', 'validacion-emocional']),
  card('psicologia', 'Agente Psicología', 'Orientar sobre apoyo psicosocial y preparar derivación voluntaria.', 'psicologia',
    'No psicoterapia, pruebas diagnósticas ni clasificación de trastornos.', ['apoyo-psicosocial', 'preparacion-consulta']),
  card('clinico', 'Agente Clínico', 'Organizar dudas para el equipo de salud y recuperar educación revisada.', 'clinico',
    'No diagnosticar, interpretar exámenes, decidir tratamientos o dosis; urgencias pasan a contingencia.', ['educacion-general', 'preparacion-preguntas']),
  card('legal', 'Agente Legal-Administrativo', 'Recuperar orientación administrativa vigente con fuentes.', 'legal',
    'No asesoría jurídica definitiva ni beneficios inventados.', ['orientacion-administrativa']),
  card('derivacion', 'Agente Derivación', 'Registrar y seguir solicitudes locales para intervención humana.', 'coordinacion',
    'No afirmar envío ni aceptación por un profesional sin evidencia.', ['solicitud-local']),
  card('conocimiento', 'Agente Gestión del Conocimiento', 'Recuperar documentos internos según permisos.', 'institucional',
    'No exponer material restringido ni aprobar documentos por su cuenta.', ['recuperacion-institucional']),
  { id: 'supervisor', name: 'Supervisor Orquestador', version: '0.5.0',
    goal: 'Seleccionar especialista y aplicar compuertas antes de usar herramientas.',
    type: 'goal-based-deterministic', permissions: [],
    skills: ['routing', 'presupuesto-de-saltos', 'auditoria'],
    boundary: 'No añade contenido clínico ni modifica permisos.',
    execution: 'deterministic; no-A2A-wire-protocol', approval: 'revision-humana-pendiente' },
])

export function agentCard(id) {
  const key = id === 'emocional' ? 'empatico' : id
  const found = AGENT_CARDS.find((item) => item.id === key)
  if (!found) throw new Error('Agente no registrado')
  return found
}

// Precedencia: las reglas de urgencia y decisión clínica se aplican antes en cascade.js.
export function specialty(text) {
  const value = String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/preparar.{0,30}(consulta|medico)|preguntas.{0,30}(medico|oncolog)|educacion clinica|informacion clinica/.test(value)) return 'clinico'
  if (/apoyo psicologico|psicoeducacion|afrontamiento|manejar (la |mi )?ansiedad|psicologia|preparar.{0,20}psicolog/.test(value)) return 'psicologia'
  return null
}
