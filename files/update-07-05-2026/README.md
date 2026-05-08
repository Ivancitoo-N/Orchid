# ◈ ORCHID — Multi-Agent Orchestrator

Pipeline local de agentes IA usando Ollama.

```
project-planner → subagent-creator → ejecutar fase → agent-killer → siguiente fase
```

## Requisitos

- Node.js 18+
- Ollama corriendo en `localhost:11434`
- Al menos un modelo descargado (`ollama pull llama3`)

## Instalación

```bash
npm install
npm start
```

Abre **http://localhost:3000** en tu navegador.

## Cómo funciona

1. **project-planner** — El orquestador envía la tarea a Ollama y recibe un plan en JSON con fases y agentes especializados.
2. **subagent-creator** — Por cada fase, se crean N subagentes con roles y tareas específicas.
3. **ejecutar fase** — Los agentes corren en paralelo, cada uno con su propio system prompt y contexto.
4. **agent-killer** — Al terminar la fase, se recogen los outputs, se construye un resumen de contexto, y se libera el estado de los agentes.
5. **siguiente fase** — El contexto acumulado pasa a la siguiente fase hasta completar el plan.

## Variables de entorno

| Variable     | Default                   | Descripción             |
|--------------|---------------------------|-------------------------|
| `OLLAMA_URL` | `http://localhost:11434`  | URL de Ollama           |
| `PORT`       | `3000`                    | Puerto del servidor     |

## Ejemplo de uso

Tarea: *"Write a comprehensive guide on how to grow tomatoes at home"*

Plan generado automáticamente:
- **Fase 1**: Research (researcher + fact-checker)
- **Fase 2**: Writing (writer + editor)
- **Fase 3**: Review (proofreader + formatter)
