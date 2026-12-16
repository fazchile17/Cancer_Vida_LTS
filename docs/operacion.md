# Instalación y operación en Windows

## Primera vez

1. Descarga o clona **la carpeta completa** del proyecto. No saques el EXE de esa carpeta.
2. Abre `INSTALDOR.bat`. Su equivalente para terminal es `.\INSTALDOR.ps1`. El instalador comprueba Node.js (22.13 o superior); si falta, intenta instalarlo con WinGet. Ejecuta `npm ci` y compila la interfaz. En modo normal también prepara Ollama y Qwen; descarga el modelo solo si falta.
3. Abre `ARRANQUE.exe` o `ARRANQUE.bat`. Si Windows no admite el EXE sin firma, usa el BAT según las políticas de tu equipo. En PowerShell puedes usar `.\ARRANQUE.ps1`.
4. Entra a `http://127.0.0.1:5173`. Prueba con una cuenta ficticia de [la guía de uso](flujos.md).
5. Pulsa **Q en la consola del lanzador** al terminar. La pestaña no se cierra sola y cerrar la pestaña tampoco apaga la aplicación.

La instalación inicial puede requerir internet, espacio para Node/npm y el modelo, y permiso para instalar software. El servidor y el modelo no necesitan conectarse a un servicio de inferencia remoto. El lanzador no se instala como servicio de Windows.

## Demo sin el modelo

Para un equipo con poco margen de recursos, desde PowerShell:

```powershell
.\INSTALDOR.bat -SinModelo
.\ARRANQUE.bat -SinModelo
```

La sesión, los datos, la búsqueda y las rutas deterministas siguen disponibles. No esperes generación con Qwen en ese modo.

## Si algo no arranca

| Mensaje o situación | Qué revisar |
| --- | --- |
| Falta Node o las dependencias | Ejecuta el instalador. Si WinGet no está disponible, usa el Instalador de aplicaciones de Windows o pide al equipo de TI que prepare Node y Ollama. |
| Tras instalar no reconoce Node u Ollama | Cierra esa consola, abre otra y reintenta. |
| Puerto ocupado | Revisa si ya abriste otro lanzador. Para usar otros puertos, modifica `CANCERVIDA_PORT` y `VITE_PORT` en `.env`; no uses el mismo para ambos. El arranque no mata procesos ajenos. |
| La página no se abre sola | Abre manualmente la URL que sale en consola. Si no responde, revisa `backend/data/logs/`. |
| Hay chat pero no generación | Confirma que no se usó `-SinModelo`, que Ollama responde localmente y que el modelo está presente. Revisa `/api/health` después de una consulta que requiera inferencia. |
| No se puede iniciar el EXE | El EXE no está firmado. Usa el BAT si la política local lo permite. No es necesario desactivar protecciones. |
| Windows tiene una variable LIB con rutas antiguas (por ejemplo, PortAudio) | Usa el instalador y lanzador de esta versión. El auxiliar C# se compila sin leer LIB y el valor original se restaura al terminar. No necesitas editar las variables de Windows ni crear la carpeta antigua. |

## Configuración y ejecución manual

`.env.example` documenta los valores iniciales; el instalador crea `.env` solo si no existe. API por defecto: `127.0.0.1:8787`. Interfaz: `127.0.0.1:5173`. Ollama: `127.0.0.1:11434`.

Si no usas el lanzador, copia `.env.example` a `.env`, ejecuta `npm ci` y abre `npm run start:local` y `npm run dev` en dos terminales. Si cambias el puerto API manualmente, actualiza también `VITE_API_PROXY` en `.env`. Cierra ambos procesos con **Ctrl+C** en sus respectivas terminales. No confundas `npm run build` con un servidor desplegado: solo genera los archivos del frontend.

El EXE se recompila con `.\scripts\compilar-arranque.ps1`. Su fuente está en `scripts/Arranque.cs`; la supervisión de procesos de Windows está en `scripts/ProcessJob.cs`.


## Simular una reinstalación

Primero cierra CáncerVida con **Q**. Ejecuta estos comandos desde la raíz:

```powershell
.\LIMPIAR.bat                             # Vista previa, no borra nada
.\LIMPIAR.bat -Aplicar                     # Borra node_modules y dist
.\LIMPIAR.bat -Aplicar -IncluirModelo      # Además retira el Qwen exacto del Ollama local
.\INSTALDOR.bat                            # Vuelve a instalar y compilar
```

También puedes invocar `.\LIMPIAR.ps1` con las mismas opciones y usar `-WhatIf`. El modelo es un recurso compartido: si lo eliminas, otras apps que usen **qwen3:1.7b-q4_K_M** tendrán que volver a descargarlo. Para retirarlo, el Ollama local debe estar ejecutándose. La limpieza no quita Node.js, Ollama ni otros modelos, y conserva `.env`, el código, la base SQLite y los respaldos. Esto prueba la reinstalación de las dependencias del proyecto, **no** la instalación de Windows desde cero.
