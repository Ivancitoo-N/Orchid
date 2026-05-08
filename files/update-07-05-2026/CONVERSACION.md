# ORCHID - Conversación completa

## Objetivo
- Crear un sistema de orquestación multi-agente donde un "orquestador" coordina las fases del proyecto: project-planner analiza → subagent-creator crea agentes por fase → cada agente ejecuta → agent-killer elimina agentes completados

## Restricciones y Preferencias
- Orquestador debe ser un agente "primary", no subagente
- Usuario quiere ver respuestas en navegador, no terminal
- Workflow: fase1 agente → completo → eliminado → fase2 → completo → eliminado → completo
- Auto-ejecutar sin preguntar

## Progreso

### Hecho
- Creado ~/.config/opencode/agents/ con: orquestador.md, project-planner.md, subagent-creator.md, agent-killer.md
- Creado bridge.js en carpeta opencode-agents-visualizer
- Creado bridge-chat.html y bridge-control.html
- Creado opencode.json para configurar orquestador como primary
- Encontrado sistema ORCHID en C:\Users\ivanc\Desktop\Server agent
- Instalado y iniciado ORCHID server en localhost:3000/3001

### En Progreso
- testing ORCHID en http://localhost:3001

### Bloqueado
- Ninguno - ORCHID está corriendo

## Decisiones Clave
- Usuario tenía proyecto ORCHID existente con el workflow exacto deseado
- ORCHID usa Ollama localmente (más rápido, sin costos API)
- Tiene UI integrada

## Próximos Pasos
- Testear ORCHID con proyecto "Escribe un libro sobre Ammitatsu"
- Verificar fases ejecutan y agentes se crean/eliminan visualmente

## Contexto Crítico
- ORCHID corriendo: http://localhost:3001
- Usa Ollama en localhost:11434 con modelo llama3.2:3b
- UI muestra spawn/execución/deleción de agentes en tiempo real

---

## Problemas y Soluciones

### Error 1: Cannot GET /
**Problema:** Servidor no servía archivos en ruta raíz
**Solución:** 
- Cambiar `app.use(express.static('public'))` a `app.use(express.static('.'))`
- Añadir route `/` manual:
```javascript
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
```

### Error 2: Puerto 3000 en uso
**Problema:** address already in use :::3000
**Solución:** Cambiar puerto a 3001:
```javascript
const PORT = process.env.PORT || 3001;
```

### Error 3: Modelo rehúsa escribir ficción
**Problema:** llama3.2:3b se niega a escribir contenido creativo sobre mitología fictional
**Solución:** Instalar modelo qwen2.5:7b más grande y creativo:
```bash
ollama pull qwen2.5:7b
```

---

## Código modificado (server.js)

```javascript
// Puerto
const PORT = process.env.PORT || 3001;

// Static files
app.use(express.static('.'));

// Route raíz
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
```

---

## Archivos en update-07-05-2026
- server.js
- index.html
- package.json
- package-lock.json
- README.md
- start.bat
- CHANGELOG.md
- watch.ps1
- CONVERSACION.md