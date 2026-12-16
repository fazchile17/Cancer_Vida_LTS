# API REST local

La interfaz usa `/api` por el proxy de Vite. Al ejecutar la API directamente, la base predeterminada es `http://127.0.0.1:8787`. Los cuerpos se envían como JSON. Las rutas protegidas usan `Authorization: Bearer <token de sesión local>`. No copies tokens reales a reportes o commits.

| Método y ruta | Función / control |
| --- | --- |
| `GET /api/health`, `GET /api/ready` | Estado de la API, base, índice e inferencia. No requieren sesión. |
| `POST /api/auth/login` | Recibe `username` y `password`; devuelve sesión. |
| `GET /api/auth/me`, `POST /api/auth/logout` | Consulta y cierre de sesión. |
| `GET /api/chats`, `POST /api/chats` | Lista o crea chats de la cuenta. |
| `GET /api/chats/:id/messages`, `POST /api/chats/:id/messages` | Consulta o envía mensajes en el chat propio. Incluye controles contra duplicados. |
| `GET /api/agents`, `POST /api/search` | Catálogo de roles y búsqueda según los permisos del usuario. |
| `GET /api/referrals` | Lista solicitudes propias o las del equipo, según rol. |
| `PATCH /api/referrals/:id` | Avanza el estado de una solicitud. Solo equipo. |
| `GET /api/knowledge/documents`, `GET /api/knowledge/documents/:id` | Lista o consulta documentos permitidos. |
| `POST /api/knowledge/documents`, `POST /api/knowledge/documents/:id/retire` | Incorpora o retira documentos. Solo equipo. |
| `GET /api/me/export`, `DELETE /api/me/data` | Exporta o borra datos de la propia cuenta. App local; no sincroniza con servicios externos. |
| `GET /api/admin/audit`, `GET /api/admin/report` | Auditoría y reporte con control de rol. |
| `POST /api/admin/backup`, `/restore`, `/purge`, `/settings` | Operaciones administrativas locales. Usar solo en una instancia de prueba o con respaldo verificado. |

## Importación

El panel envía el campo `markedText`. Para cargar archivo, la API acepta `kind` (uno de `txt`, `md`, `docx`, `pdf`) y `contentBase64`. Se pueden indicar `title`, `domain`, `access` y `owner`. El archivo decodificado admite hasta **1.000.000 bytes**; para PDF se extrae texto de **hasta 20 páginas** y se necesita Python con `pypdf`. No se procesa OCR. Se registra la incorporación y se responde con `approved: false`.

```mermaid
sequenceDiagram
    participant E as Equipo autenticado
    participant A as API de documentos
    participant S as SQLite
    E->>A: POST con texto marcado o archivo
    A->>A: Comprobar rol y convertir material
    A->>S: Guardar ficha, fragmentos y auditoría
    A-->>E: 201 e incorporación sin aprobación
```

Para ver los nombres exactos de campos y validaciones, revisa [las rutas y su implementación](../backend/src/app.js) y [las pruebas de integración](../backend/test/local.test.js).
