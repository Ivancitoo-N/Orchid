# ◈ ORCHID — Multi-Agent Orchestrator

Un pipeline local de agentes de Inteligencia Artificial que trabajan en equipo utilizando **Ollama**. 

El sistema desglosa tareas complejas en un plan de proyecto por fases, asigna roles de expertos a distintos subagentes, y consolida sus resultados en un documento final altamente profesional.

## ⚙️ Cómo funciona el Pipeline

```text
Planificación ➔ Creación de Agentes ➔ Ejecución Secuencial ➔ Recopilación de Fase ➔ Consolidación Final
```

1. **Project Planner:** El modelo orquestador recibe la tarea, la divide en fases (ej: Investigación, Redacción, Revisión) y define los roles profesionales necesarios para cada una.
2. **Enrutamiento Inteligente de Modelos:** Dependiendo de la complejidad del rol (ej: `deep` para analistas, `light` para formateadores), el sistema asigna el modelo de Ollama más adecuado (`deep`, `mid` o `fast`) para optimizar recursos.
3. **Ejecución Secuencial:** Los agentes se ejecutan uno por uno (con pausas de enfriamiento) para evitar la sobrecarga de la CPU/GPU local, compartiendo contexto entre ellos.
4. **Agent Killer:** Al finalizar cada fase, se recopilan los outputs y se genera un resumen de contexto que heredará la siguiente fase.
5. **Consolidación:** Al terminar todas las fases, un modelo avanzado ("deep") sintetiza todo el trabajo en un documento único y coherente.

## 🚀 Requisitos

- **Node.js** (v18 o superior)
- **Ollama** ejecutándose localmente en `http://localhost:11434`
- Varios modelos descargados en Ollama para aprovechar el enrutamiento inteligente (ej: `ollama pull qwen2.5:7b`, `ollama pull llama3`, etc.)

## 📦 Instalación y Uso

1. Instala las dependencias (dentro de la carpeta `files/`):
   ```bash
   cd files
   npm install
   ```
2. Inicia el servidor:
   ```bash
   npm start
   ```
3. Abre **http://localhost:3001** en tu navegador.

## 🛠️ Exportación de Resultados

Una vez que el pipeline finaliza, puedes exportar el documento generado a la ruta local `Desktop/Server agent/Outputs` en los siguientes formatos:
- **Markdown (.md)**
- **HTML (.html)** renderizado con estilos limpios y profesionales.
- **Texto plano (.txt)**

## 🔧 Variables de Entorno

Puedes configurar el comportamiento del servidor modificando las siguientes variables:

| Variable     | Default                   | Descripción             |
|--------------|---------------------------|-------------------------|
| `OLLAMA_URL` | `http://localhost:11434`  | URL de conexión a Ollama |
| `PORT`       | `3001`                    | Puerto del servidor Web |
