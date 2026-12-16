# Verificación y estado del prototipo

## Comandos

```text
npm ci
npm test
npm run lint
npm run build
```

El test de Qwen real se omite si Ollama no responde o el modelo no está disponible. `npm run demo:mas` permite recorrer casos ficticios de agentes desde la terminal. `npm run eval:retrieval` mide recuperación de documentos de prueba, no exactitud clínica. `ARRANQUE.bat -Prueba -SinNavegador` verifica la UI, el proxy y el inicio de sesión usando una base temporal y luego apaga lo que abrió.

## Última evidencia disponible para esta copia

| Comprobación | Resultado registrado | Lo que no demuestra |
| --- | --- | --- |
| Suite local del 16 de diciembre de 2026 | 45 de 45 aprobadas, incluida generación real con Qwen por la API. | Calidad clínica, rendimiento con varios usuarios o validez en los PCs de la Fundación. |
| Interfaz, lint y build | Compilación, arranque e inicio de sesión probados. | Compatibilidad con cada PC o navegador. |
| Derivación | Registro pendiente en demo y actualización por el equipo. | Recepción real por un profesional o tiempos de respuesta institucionales. |
| Archivos | DOCX de prueba ingresado por API; texto pegado en panel disponible. | Adjuntar archivos desde la interfaz, OCR o extracción validada para todo PDF. |
| Instalación y cierre Windows | Instalador probado con herramientas presentes; EXE y BAT liberaron sus puertos. El conflicto de puerto no cerró un servicio ajeno. | Primer arranque en un PC sin Node ni Ollama. |
| Búsqueda | Recuperación léxica y citas disponibles. | Uso de un encoder semántico real o eficacia del modelo en casos clínicos. |

## Recorrido corto para una demo

1. Abre el lanzador e inicia como `paciente.demo`.
2. Pregunta cómo preparar una consulta: verifica que no se indique tratamiento.
3. Solicita apoyo psicológico: verifica que se registre una derivación pendiente y no se anuncie un envío externo.
4. Entra con `profesional.demo` y comprueba la solicitud en el panel.
5. Cierra con **Q** en el lanzador. No uses datos reales.

**Pendiente para acreditar un piloto:** revisión de contenido por la Fundación, prueba en sus propios equipos, circuito de derivación con responsables y medición con criterios acordados. No se acredita TRL 7 con estas pruebas.
