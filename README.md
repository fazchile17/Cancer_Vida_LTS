# CáncerVida

Prototipo local de orientación y acompañamiento. Incluye chat, agentes especializados, recuperación de fuentes con citas y registro de derivaciones. Es una **demo con datos ficticios**, no un servicio clínico ni un piloto validado en la Fundación.

## Abrir la demo en Windows

1. Descarga o clona **la carpeta completa** del proyecto. Si descargaste un ZIP, extráelo antes de ejecutar.
2. Abre **`INSTALDOR.bat`** una vez. Necesita internet la primera vez. Prepara Node.js, dependencias, Ollama y el modelo Qwen si faltan. WinGet puede pedir permisos. Si prefieres PowerShell: `.\INSTALDOR.ps1`.
3. Abre **`ARRANQUE.exe`** o **`ARRANQUE.bat`**. Espera el mensaje «CáncerVida listo». Si no se abre automáticamente, visita **http://127.0.0.1:5173**. El EXE no está firmado; si el equipo no lo admite, usa el BAT conforme a su política.
4. Ingresa con **`paciente.demo`** o **`profesional.demo`**. Contraseña inicial de demo: **`demo-local-2026`**. No ingreses datos reales.
5. Para apagarlo pulsa **Q en la ventana de ARRANQUE**. Se detienen solo los servicios que inició el lanzador. Cerrar la pestaña no apaga la app.

Si el equipo no puede correr Qwen, lanza el instalador y el arranque con `-SinModelo`. Si un puerto está ocupado, revisa si ya hay otra instancia o cambia `CANCERVIDA_PORT` y `VITE_PORT` en `.env`. Los logs del arranque están en `backend/data/logs/`. Hay más casos en la [guía de operación](docs/operacion.md).

Para repetir la instalación, usa `LIMPIAR.bat` para ver qué se puede quitar. El procedimiento está en [Simular una reinstalación](docs/operacion.md#simular-una-reinstalación).

## Qué puedes probar

- **Chat:** respuestas guiadas por roles, con citas cuando hay fuentes elegibles.
- **Derivación:** solicitud local con seguimiento en el panel del equipo. No se envía un correo ni se afirma que un profesional ya la recibió.
- **Documentos:** el equipo puede pegar texto con su ficha en el panel. **No hay botón para adjuntar archivos en la interfaz**. La API permite importar TXT, Markdown, DOCX y PDF; PDF requiere Python y `pypdf`. Incorporar no equivale a aprobar.

## Cómo está hecho

**React + Vite** muestran la interfaz. Una **API REST en Node.js** controla sesiones y roles, usa **SQLite** para los datos locales y aplica la lógica de agentes y recuperación. **Ollama + Qwen** se usan solo cuando corresponde generar una respuesta. Sin el modelo, la demo conserva sus flujos deterministas; no se conecta a una nube de inferencia.

| Carpeta | Contenido |
| --- | --- |
| `frontend/` | Interfaz de chat y panel. |
| `backend/` | API, SQLite, orquestación, recuperación y pruebas. |
| `scripts/` | Código y compilación del lanzador Windows. |
| `docs/` | Documentación y diagramas Mermaid. |

**[Lee la documentación completa](docs/README.md)** · [Arquitectura y componentes](docs/arquitectura.md) · [Agentes](docs/agentes.md) · [Flujos de uso](docs/flujos.md) · [API local](docs/api.md) · [Datos y privacidad](docs/datos.md) · [Pruebas y alcance](docs/verificacion.md).

## Ejecutar y comprobar desde terminal

Requiere Node.js **22.13 o superior**. Ejecuta `npm ci`, copia `.env.example` a `.env` y abre `npm run start:local` y `npm run dev` en dos terminales. Ollama debe estar activo en el mismo PC si quieres generación local. Para comprobar cambios: `npm test`, `npm run lint` y `npm run build`. No se incluyen bases de uso previo ni credenciales reales.

## Soporte

**Bruno Andres Aguayo Diaz** · [bruno.adiaz2002@gmail.com](mailto:bruno.adiaz2002@gmail.com)

En un reporte de soporte, indica el paso que falló y el mensaje de error; no adjuntes datos de pacientes ni claves.
