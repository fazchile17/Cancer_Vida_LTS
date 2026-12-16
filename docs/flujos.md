# Flujos de uso de la demo

Todas estas cuentas son ficticias. La contraseña inicial compartida de demo es `demo-local-2026` salvo configuración explícita. No expongas el servicio fuera del PC ni uses estas cuentas en producción.

| Cuenta | Vista y acciones principales |
| --- | --- |
| `paciente.demo` | Chat, historial propio, referencias habilitadas para su rol y solicitudes propias. |
| `familia.demo` | Chat, historial propio y fuentes permitidas para familia. |
| `profesional.demo` | Panel del equipo, documentos según permisos y gestión de derivaciones. No da acceso al texto de chats ajenos. |
| `admin.demo` | Panel del equipo y funciones administrativas adicionales en la API. |

## Derivación

1. Desde una cuenta paciente, pide una derivación a apoyo psicológico. La demo registra una solicitud **pendiente**.
2. Desde una cuenta del equipo, revisa la solicitud y avanza su estado.
3. La cuenta que la pidió puede consultar su propio estado. Un estado no sustituye la recepción real de un profesional.

```mermaid
stateDiagram-v2
    [*] --> Pendiente: solicitud local
    Pendiente --> Aceptada: equipo revisa
    Aceptada --> En_curso: equipo gestiona
    En_curso --> Cerrada: equipo cierra
```

La prueba interna comprobó el registro local. No hay correo automático al profesional. En un piloto, la Fundación debe designar quién recibe, en qué plazo responde y qué hacer si nadie toma la solicitud.

## Incorporación de documentos

- **Interfaz:** entra con cuenta del equipo. En el panel puedes **pegar texto con su ficha** y pulsar **Incorporar sin aprobar**. No hay selector para adjuntar un archivo desde el navegador.
- **API:** una cuenta de equipo puede importar TXT, MD, DOCX o PDF usando [el formato documentado](api.md). DOCX se probó con una fuente ficticia. PDF depende de Python y `pypdf`; no hay OCR para escaneos.
- **Revisión:** importar un archivo no lo acredita ni lo habilita como fuente validada. En la demo se distinguen las fichas de laboratorio; no existe un flujo institucional de aprobación validado en esta entrega.

```mermaid
flowchart LR
    T["Pegar texto en el panel"] --> I["Incorporar"]
    F["Importar archivo por API"] --> I
    I --> P["Registro y metadatos locales"]
    P --> R{"¿Fuente elegible para el rol y el perfil?"}
    R -->|"Sí"| C["Recuperación y citas"]
    R -->|"No"| N["No se usa como fuente elegible"]
```
