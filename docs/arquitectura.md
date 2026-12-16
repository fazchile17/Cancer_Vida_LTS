# Arquitectura y componentes

El prototipo corre en un PC. Vite sirve la interfaz y reenvía las peticiones de la app a una API REST en Node.js. La API verifica los permisos, administra las fuentes y decide cuándo invocar el modelo. El navegador **no accede directamente a SQLite ni a Ollama**.

```mermaid
flowchart LR
    U["Persona usuaria"] --> UI["React: chat y panel"]
    UI -->|"HTTP /api"| V["Vite: 127.0.0.1:5173"]
    V -->|"Proxy local"| A["API Node.js: 127.0.0.1:8787"]
    A --> AUTH["Sesión y permisos"]
    AUTH --> ORQ["Supervisor y reglas"]
    ORQ --> RET["Recuperación léxica y citas"]
    ORQ --> DER["Derivaciones locales"]
    RET --> DB[("SQLite")]
    DER --> DB
    A --> DB
    ORQ -->|"Solo si corresponde"| O["Ollama: 127.0.0.1:11434"]
    O --> Q["Qwen 1.7B cuantizado"]
```

## Qué usa y cómo

| Componente | Uso real | Dónde verlo |
| --- | --- | --- |
| React 18 | Renderiza el login, historial, chat, referencias y panel del equipo. | [Interfaz](../frontend/App.jsx) |
| Vite 5 | Sirve la demo en desarrollo, reenvía `/api` y genera `dist/` al compilar. El build por sí solo no trae una API. | [Configuración Vite](../vite.config.js) |
| Tailwind CSS y PostCSS | Estilos, paleta, estados y diseño adaptable. La copia no carga tipografías externas. | [Tailwind](../tailwind.config.js) · [CSS](../frontend/styles/globals.css) |
| Node.js ≥22.13 y API REST | Recibe JSON, verifica roles, maneja chat, documentos, derivaciones y operaciones de datos. Usa módulos nativos, incluido `node:http`. | [API](../backend/src/app.js) · [Configuración](../backend/src/config.js) |
| SQLite con `node:sqlite` | Persiste cuentas de demo, sesiones, historial, fuentes, solicitudes y auditoría local. No requiere un servidor de base de datos aparte. | [Esquema y persistencia](../backend/src/db.js) |
| Orquestador y MCP | Selecciona un rol lógico y controla qué herramientas y fuentes puede usar. MCP corre dentro del proceso o por `stdio` para integración local, no por HTTP. | [Orquestación](../backend/src/cascade.js) · [MCP](../backend/src/mcp) |
| Recuperación e índice | Busca texto por coincidencias léxicas y devuelve referencias. Hay soporte experimental de vectores, pero no se verificó un encoder real; el arranque de demo configura búsqueda léxica. | [Recuperación](../backend/src/retrieval.js) · [Embeddings](../backend/src/embeddings.js) |
| Ollama y `qwen3:1.7b-q4_K_M` | Motor local compartido para generar algunas respuestas. Las reglas de urgencia, abstención y coordinación no dependen de él. No hay inferencia de respaldo en nube. | [Adaptador](../backend/src/inference.js) · [Ejemplo de entorno](../.env.example) |
| Conversión de documentos | Lee TXT, MD y DOCX desde la API. PDF usa Python y `pypdf` como extra; no viene en el instalador normal de la demo. | [Conversión](../backend/src/textutil.js) |
| PowerShell, BAT y EXE | Preparan dependencias, arrancan API e interfaz y apagan solo los procesos iniciados por el lanzador. El EXE invoca el PS1, por lo que no reemplaza al resto de archivos. | [Instalador](../INSTALDOR.ps1) · [Arranque](../ARRANQUE.ps1) · [Fuente del EXE](../scripts/Arranque.cs) |
| Pruebas nativas de Node y ESLint | Comprueban comportamiento, permisos y regresiones del perfil local, y revisan el código. | [Pruebas](../backend/test) · [Comandos](../package.json) |

**No forma parte de esta copia:** Firebase, GraphQL, A2A por red, MCP por HTTP, Docker validado, un corpus clínico aprobado ni un despliegue productivo. Los siete roles son módulos del mismo backend, no siete microservicios.
