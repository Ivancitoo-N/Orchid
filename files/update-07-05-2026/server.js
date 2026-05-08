const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.'));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';

// In-memory run state: runId → { clients[], events[] }
const runs = new Map();

// ─── SSE helpers ────────────────────────────────────────────────────────────

function getOrCreateRun(runId) {
  if (!runs.has(runId)) runs.set(runId, { clients: [], events: [] });
  return runs.get(runId);
}

function emit(runId, type, data) {
  const run = getOrCreateRun(runId);
  const event = { type, data, ts: Date.now() };
  run.events.push(event);
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  run.clients.forEach(client => { try { client.write(payload); } catch (_) {} });
}

// ─── Ollama client ───────────────────────────────────────────────────────────

async function callOllama(model, messages, wantJson = false) {
  const body = { model, messages, stream: false };
  if (wantJson) body.format = 'json';

  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Ollama ${res.status}: ${txt.slice(0, 200)}`);
  }

  const data = await res.json();
  return data.message?.content ?? '';
}

function extractJson(raw) {
  // Try direct parse first
  try { return JSON.parse(raw); } catch (_) {}
  // Extract first JSON block from markdown / extra text
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/) ||
                raw.match(/(\{[\s\S]*\})/);
  if (match) {
    try { return JSON.parse(match[1]); } catch (_) {}
  }
  throw new Error(`Could not parse JSON from model response:\n${raw.slice(0, 400)}`);
}

// ─── Pipeline stages ─────────────────────────────────────────────────────────

const PLANNER_SYSTEM = `You are a project planning AI. Your job is to decompose a task into 2–4 sequential phases.
Each phase should have 2–3 specialized agents with distinct roles.

Respond ONLY with a valid JSON object — no markdown, no explanation, nothing else.

Schema:
{
  "project_name": "Short descriptive name",
  "phases": [
    {
      "id": 1,
      "name": "Phase name",
      "objective": "What this phase delivers",
      "agents": [
        { "role": "Role title", "task": "Concrete task for this agent" }
      ]
    }
  ]
}`;

async function projectPlanner(runId, task, model) {
  emit(runId, 'planner:thinking', { message: 'Analyzing task and building execution plan...' });

  const raw = await callOllama(model, [
    { role: 'system', content: PLANNER_SYSTEM },
    { role: 'user',   content: `Task: ${task}` }
  ], true);

  const plan = extractJson(raw);

  if (!plan.phases || !Array.isArray(plan.phases)) {
    throw new Error('Planner returned invalid plan structure');
  }

  emit(runId, 'planner:done', { plan });
  return plan;
}

async function runAgent(runId, phase, agentDef, agentIndex, projectContext, model) {
  const agentId = `ph${phase.id}-ag${agentIndex}`;

  emit(runId, 'agent:created', {
    agentId,
    phaseId: phase.id,
    role: agentDef.role,
    task: agentDef.task,
  });

  // Small stagger so the UI shows spawning sequence
  await new Promise(r => setTimeout(r, agentIndex * 400));

  emit(runId, 'agent:working', { agentId, phaseId: phase.id, role: agentDef.role });

  const output = await callOllama(model, [
    {
      role: 'system',
      content: `You are a specialized AI agent. Your role: ${agentDef.role}.
You are part of a multi-agent pipeline.

Project context:
${projectContext}

Current phase: "${phase.name}" — ${phase.objective}

Be concise and focused. Deliver your work product directly without preamble.`,
    },
    { role: 'user', content: agentDef.task },
  ]);

  emit(runId, 'agent:done', { agentId, phaseId: phase.id, role: agentDef.role, output });

  return { agentId, role: agentDef.role, task: agentDef.task, output };
}

function agentKiller(runId, phase, results) {
  results.forEach(r => {
    emit(runId, 'agent:killed', { agentId: r.agentId, phaseId: phase.id, role: r.role });
  });

  // Build a compact context summary for the next phase
  const summary = results
    .map(r => `[${r.role}]\n${r.output.slice(0, 500)}`)
    .join('\n\n---\n\n');

  emit(runId, 'phase:done', { phaseId: phase.id, phaseName: phase.name, summary });
  return summary;
}

async function consolidate(runId, task, projectName, phaseContexts, model) {
  emit(runId, 'orchestrator:consolidating', { message: 'Merging all phase outputs...' });

  const context = phaseContexts.join('\n\n═══════════════════\n\n');

  const output = await callOllama(model, [
    {
      role: 'system',
      content: 'You are a synthesis AI. Consolidate multi-phase project results into a coherent final output. Be comprehensive yet concise.',
    },
    {
      role: 'user',
      content: `Original task: ${task}\nProject: ${projectName}\n\nPhase results:\n${context}\n\nProvide the final consolidated output.`,
    },
  ]);

  emit(runId, 'pipeline:done', { output });
  return output;
}

// ─── Orchestration entry point ───────────────────────────────────────────────

async function runOrchestration(runId, task, model) {
  try {
    emit(runId, 'orchestrator:start', { task, model, message: 'Pipeline initializing...' });

    const plan = await projectPlanner(runId, task, model);

    let projectContext = `Project: ${plan.project_name}\nTask: ${task}\n`;
    const phaseContexts = [];

    for (const phase of plan.phases) {
      emit(runId, 'phase:start', { phase });

      emit(runId, 'creator:spawning', {
        phaseId: phase.id,
        count: phase.agents.length,
        message: `Spawning ${phase.agents.length} agents for "${phase.name}"`,
      });

      // Run agents in parallel within each phase
      const results = await Promise.all(
        phase.agents.map((agentDef, idx) =>
          runAgent(runId, phase, agentDef, idx, projectContext, model)
        )
      );

      const phaseSummary = agentKiller(runId, phase, results);

      const fullContext = `Phase ${phase.id}: ${phase.name}\nObjective: ${phase.objective}\n\n${phaseSummary}`;
      phaseContexts.push(fullContext);
      projectContext += `\n${fullContext}\n`;
    }

    await consolidate(runId, task, plan.project_name, phaseContexts, model);

  } catch (err) {
    emit(runId, 'pipeline:error', { message: err.message });
  }
}

// ─── Routes ─────────────────────────────────────────────────────────────────

// List available Ollama models
app.get('/api/models', async (req, res) => {
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`);
    if (!r.ok) return res.status(502).json({ error: 'Ollama unavailable' });
    const data = await r.json();
    res.json(data.models?.map(m => m.name) ?? []);
  } catch {
    res.status(502).json({ error: 'Cannot reach Ollama at ' + OLLAMA_URL });
  }
});

// Start a new run
app.post('/api/run', (req, res) => {
  const { task, model } = req.body;
  if (!task?.trim()) return res.status(400).json({ error: 'task is required' });
  if (!model?.trim()) return res.status(400).json({ error: 'model is required' });

  const runId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  getOrCreateRun(runId);
  res.json({ runId });

  // Fire and forget — SSE carries the results
  runOrchestration(runId, task.trim(), model.trim());
});

// SSE stream for a run
app.get('/api/stream/:runId', (req, res) => {
  const { runId } = req.params;
  const run = getOrCreateRun(runId);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Replay buffered events for reconnects
  run.events.forEach(e => {
    res.write(`data: ${JSON.stringify(e)}\n\n`);
  });

  run.clients.push(res);
  req.on('close', () => {
    run.clients = run.clients.filter(c => c !== res);
  });
});

// ─── Boot ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\n  ◈ ORCHID Orchestrator\n`);
  console.log(`  UI   → http://localhost:${PORT}`);
  console.log(`  API  → http://localhost:${PORT}/api`);
  console.log(`  LLM  → ${OLLAMA_URL}\n`);
});
