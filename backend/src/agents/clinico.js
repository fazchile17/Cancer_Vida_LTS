export const clinicalPolicy = Object.freeze({
  id: 'clinico', domain: 'clinico', tools: ['context_schema', 'search_context'],
  instruction: 'Educación general con fuentes revisadas y preparación de preguntas. No interpretar exámenes, diagnosticar, calcular riesgo, indicar tratamientos o dosis.',
  introduce: 'Soy el módulo Clínico de educación general. Puedo ayudarte a organizar preguntas para tu equipo de salud. No interpreto exámenes, diagnostico ni indico tratamientos o dosis.',
  fixture: 'Una persona ficticia quiere preparar preguntas para una consulta médica.',
})
