# ORCHID - Conversación completa 8-5-2026

## Objetivo
- Crear sistema de orquestación multi-agente conUI visual
- Modelos por tier: deep (32b), mid (14b), fast (7b)
-auto-selección de modelo según rol del agente

## Cambios realizados

### Modelos instalados
- qwen2.5:32b (19 GB) - deep tier
- qwen2.5:14b (9 GB) - mid tier
- qwen2.5:7b (4.6 GB) - fast tier

### server.js
- Sistema de routing por tier (ROLE_PATTERNS)
- pickModel() selecciona deep/mid/fast automáticamente según rol
- Timeout eliminado (sin AbortSignal)
- Puerto: 3001

### index.html
- 3 selectores de modelo (deep/mid/fast)
-auto-detección por tamaño (32b→deep, 14b→mid, 7b→fast)
- Agent cards muestran punto de color + modelo usado

### ROUTING LÓGICA
```
deep:    research|analys|expert|scientist|planner|architect|coder|engineer|synthesiz...
writer:  writ|editor|content|author|narrator|storytell...
light:   format|classif|tag|extract|sort|list...
```

### start.bat (nuevo)
- Mata proceso existente en puerto 3001
- Inicia servidor
- Abre navegador

## Problemas y Soluciones

### Error 1: EADDRINUSE puerto 3000
**Problema:** Puerto en uso
**Solución:** Cambiar a puerto 3001

### Error 2: Cannot GET /
**Problema:** static路径 incorrecto
**Solución:**
```javascript
app.use(express.static('.'));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
```

### Error 3: Planner timeout
**Problema:** qwen2.5:32b lento (>3 min para JSON)
**Solución:** Eliminar timeout por completo

### Error 4: fetch failed
**Problema:** Error genérico, posiblemente timeouto conexión
**Solución:** Timeout eliminado del fetch

## Modelo recomendado

| Tier | Modelo | Uso |
|------|--------|-----|
| deep | qwen2.5:32b | Investigadores, planners, síntesis |
| mid | qwen2.5:14b | Escritores, editores |
| fast | qwen2.5:7b | Formatters, clasificadores |

##Archivos en actualización 8-5-2026
- server.js
- index.html
- package.json
- start.bat
- CONVERSACION.md (este archivo)

## Notas
-Mayor modelo = mayor calidad pero más lento
-32b puede tardar >5 min en planner
-sin timeout, espera infinita