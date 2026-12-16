# Datos, permisos y publicación

SQLite es la fuente local de estado. El navegador conserva la sesión de la demo en la pestaña. Los documentos de demostración se crean como parte de la inicialización. El repositorio no incluye archivos SQLite de una instalación previa.

```mermaid
erDiagram
    USUARIO ||--o{ SESION : inicia
    USUARIO ||--o{ CHAT : posee
    CHAT ||--o{ MENSAJE : contiene
    USUARIO ||--o{ DERIVACION : solicita
    DOCUMENTO ||--o{ FRAGMENTO : contiene
```

El diagrama muestra relaciones funcionales, no el esquema completo. El [esquema en código](../backend/src/db.js) también incluye registros para solicitudes repetidas, auditoría, configuración y estado del corpus.

## Qué comprueba hoy el prototipo

- La API valida sesión y permisos en servidor. Una cuenta no debe leer el historial de otra.
- El equipo consulta derivaciones y fuentes según su rol. Las fichas retiradas o vencidas se excluyen según las reglas de recuperación.
- En el perfil operacional, la elegibilidad de una fuente considera autorización, revisión, estado, vigencia y permisos. La demo puede usar fichas ficticias etiquetadas; eso no equivale a revisión institucional.
- Hay funciones locales de exportación, borrado, respaldo y restauración. El respaldo y la restauración se probaron con bases ficticias.

## Qué se mantiene fuera de Git

`.env`, SQLite y sus archivos auxiliares, logs, respaldos, dependencias instaladas y builds. Tampoco se publica el corpus heredado, documentos internos ni datos de pacientes. El correo visible en el README es el canal de soporte designado, no un destino para enviar información clínica ni sesiones.

## Antes de un piloto real

Confirmar un responsable de contenido y otro de derivaciones, qué información se puede conservar, acceso físico y lógico al PC, respaldo y restauración segura, permisos sobre fuentes y código, y manejo de incidentes. Si se requiere acceso desde otros equipos, definir y probar la protección del transporte y de las cuentas antes de exponer nada. Que la app corra localmente **no acredita cumplimiento normativo** ni reemplaza validación profesional.
