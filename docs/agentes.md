# Agentes y flujo de conversación

Hay siete roles lógicos en un solo proceso. El supervisor elige la ruta según la consulta, la sesión y las reglas del prototipo. **No se llama a todos los agentes para cada mensaje.**

```mermaid
flowchart TD
    I["Mensaje, sesión e historial de ese chat"] --> S["Supervisor orquestador"]
    S --> G{"¿Urgencia o decisión clínica?"}
    G -->|"Sí"| B["Contingencia o abstención sin modelo"]
    G -->|"No"| C{"Seleccionar ruta"}
    C --> E["Empático"]
    C --> P["Psicología"]
    C --> CL["Clínico"]
    C --> L["Legal-administrativo"]
    C --> D["Derivación"]
    C --> K["Gestión del conocimiento"]
    E --> M["Herramientas MCP de dominio"]
    P --> M
    CL --> M
    M --> R["Contexto permitido y respuesta"]
    L --> R
    K --> R
    D --> DB[("Solicitud local pendiente")]
```

| Rol | Función | Límite |
| --- | --- | --- |
| Supervisor | Escoge ruta y aplica reglas antes de invocar herramientas. | No altera permisos ni agrega contenido clínico. |
| Empático | Reconoce emociones y acompaña en el diálogo. | No hace terapia ni evaluación psicológica. |
| Psicología | Da orientación psicosocial general y ayuda a preparar el contacto con el equipo. | No diagnostica ni aplica pruebas psicológicas. |
| Clínico | Ayuda a preparar preguntas para el equipo tratante. | No interpreta exámenes, diagnostica, prescribe ni indica dosis. |
| Legal-administrativo | Busca orientación vigente respaldada por fuentes. | No inventa beneficios ni resuelve contradicciones entre fuentes. |
| Derivación | Registra una solicitud local y permite seguir su estado. | No afirma que alguien recibió o aceptó la solicitud sin evidencia. |
| Gestión del conocimiento | Busca documentos habilitados para el rol. | No aprueba contenido ni divulga material restringido. |

```mermaid
sequenceDiagram
    participant P as Persona usuaria
    participant F as Interfaz
    participant A as API y supervisor
    participant B as SQLite
    participant O as Ollama local
    P->>F: Enviar consulta
    F->>A: POST mensaje con sesión
    A->>B: Validar sesión y recuperar contexto autorizado
    alt Regla prioritaria o coordinación
        A-->>F: Aviso, abstención o estado de derivación
    else Respuesta conversacional
        opt Se puede usar inferencia local
            A->>O: Solicitar una generación acotada
            O-->>A: Texto generado o error
        end
        A->>B: Guardar respuesta si corresponde
        A-->>F: Texto y citas disponibles
    end
    F-->>P: Mostrar resultado
```

Empático, Psicología y Clínico cuentan con políticas separadas y herramientas MCP de dominio. No todo mensaje pasa por Ollama. Cuando falla o está apagado, la API mantiene los flujos deterministas y no deriva la consulta a una nube. Que el archivo del modelo esté instalado no significa que ya haya generado una respuesta: la señal se comprueba en `/api/health` después de una generación exitosa.
