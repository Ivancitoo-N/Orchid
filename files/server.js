const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.'));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const LOG_FILE = path.join(__dirname, 'orchid-debug.log');

function log(msg) {
  const ts = new Date().toISOString();
  const line = `[${ts}] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
}

// ─── Run state ─────────────────────────────────────────────────────────────
// runId → { clients[], events[], meta:{}, agentOutputs:{} }
const runs = new Map();

function getOrCreateRun(runId) {
  if (!runs.has(runId)) runs.set(runId, { clients: [], events: [], meta: {}, agentOutputs: {} });
  return runs.get(runId);
}

function emit(runId, type, data) {
  const run = getOrCreateRun(runId);
  const event = { type, data, ts: Date.now() };
  run.events.push(event);
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  run.clients.forEach(c => { try { c.write(payload); } catch (_) {} });
}

// ─── Ollama ─────────────────────────────────────────────────────────────────

async function callOllama(model, messages, wantJson = false, retryCount = 5) {
  log(`[OLLAMA] ===== LLAMADA ===== Modelo: ${model}, wantJson: ${wantJson}`);
  
  // Verificar que Ollama está vivo
  try {
    const health = await fetch(`${OLLAMA_URL}/api/tags`, { method: 'GET' });
    log(`[OLLAMA] Health check: ${health.status}`);
    if (!health.ok) log(`[OLLAMA] WARNING: Ollama health no OK`);
  } catch (e) {
    log(`[OLLAMA] ERROR: No se puede conectar a Ollama: ${e.message}`);
  }
  
  const body = { model, messages, stream: false };
  if (wantJson) body.format = 'json';
  
  for (let attempt = 1; attempt <= retryCount; attempt++) {
    try {
      log(`[OLLAMA] Intento ${attempt}/${retryCount}`);
      
      const res = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      
      log(`[OLLAMA] Response status: ${res.status}, ok: ${res.ok}`);
      
      if (!res.ok) { 
        const t = await res.text().catch(() => ''); 
        log(`[OLLAMA ERROR] Status not OK: ${res.status}, text: ${t.slice(0,500)}`);
        throw new Error(`Ollama ${res.status}: ${t.slice(0,200)}`); 
      }
      
      const data = await res.json();
      log(`[OLLAMA] Response received, content length: ${data.message?.content?.length || 0}`);
      
      return data.message?.content ?? '';
      
    } catch (err) {
      log(`[OLLAMA ERROR] Intento ${attempt} falló: ${err.message}`);
      if (attempt < retryCount) {
        log(`[OLLAMA] Reintentando en 10 segundos...`);
        await new Promise(r => setTimeout(r, 10000));
      }
    }
  }
  throw new Error(`Ollama failed después de ${retryCount} intentos`);
}

function extractJson(raw) {
  try { return JSON.parse(raw); } catch (_) {}
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || raw.match(/(\{[\s\S]*\})/);
  if (m) { try { return JSON.parse(m[1]); } catch (_) {} }
  throw new Error(`Cannot parse JSON:\n${raw.slice(0,400)}`);
}

// ─── Per-role model routing ──────────────────────────────────────────────────
// Keywords that map a role title → agent category
const ROLE_PATTERNS = {
  deep:    /research|analys|investigat|expert|scientist|strategist|architect|planner|auditor|evaluator|critic|coder|develop|engineer|programm|debug|synthesiz|consolidat/i,
  writer:  /writ|editor|copywriter|journalist|content|narrator|storytell|draft|compos|author/i,
  light:   /format|classif|tag|extract|label|sort|organiz|structur|list|summar(?!iz)/i,
};

function pickModel(role, modelConfig) {
  const { deep, mid, fast, orchestrator } = modelConfig;
  
  // mid (14b) para agentes - más rápido
  // deep (32b) solo para consolidación final
  if (ROLE_PATTERNS.deep.test(role))   return mid;
  if (ROLE_PATTERNS.writer.test(role)) return mid;
  if (ROLE_PATTERNS.light.test(role))  return fast;
  return mid;
}

// ─── Planner ────────────────────────────────────────────────────────────────

const PLANNER_SYSTEM = `You are a senior project architect. Decompose the given task into 2-4 sequential phases, each with 2-3 specialized agents.

Rules:
- Each phase must have a clear, measurable deliverable
- Agent roles must be specific professional titles (e.g. "Domain Expert Researcher", not "Researcher")
- Agent tasks must be concrete, 2-3 sentence descriptions with clear scope and expected output
- Phases must be sequential — later phases build on earlier ones

Respond ONLY with valid JSON, nothing else:
{
  "project_name": "3-6 word project name",
  "phases": [
    {
      "id": 1,
      "name": "Phase name",
      "objective": "Specific deliverable this phase produces",
      "agents": [
        {
          "role": "Specific Professional Title",
          "task": "Detailed 2-3 sentence description of exactly what this agent must produce, with clear scope and output format."
        }
      ]
    }
  ]
}`;

async function projectPlanner(runId, task, model) {
  log(`[PLANNER] Iniciando planner con modelo: ${model}`);
  emit(runId, 'planner:thinking', {});
  
  log(`[PLANNER] Enviando task a Ollama: "${task.slice(0,100)}..."`);
  const raw = await callOllama(model, [
    { role: 'system', content: PLANNER_SYSTEM },
    { role: 'user',   content: `Task: ${task}` }
  ], true);
  
  log(`[PLANNER] Respuesta recibida, largo: ${raw.length}`);
  log(`[PLANNER] Preview: ${raw.slice(0,300)}...`);
  
  const plan = extractJson(raw);
  if (!Array.isArray(plan.phases)) throw new Error('Invalid plan structure');
  
  log(`[PLANNER] Plan extraído: ${plan.phases.length} fases, proyecto: ${plan.project_name}`);
  emit(runId, 'planner:done', { plan });
  return plan;
}

// ─── Agent prompt builder ────────────────────────────────────────────────────

function buildAgentSystemPrompt(role, task, phase, allAgents, projectContext) {
  const peers = allAgents.filter(a => a.role !== role)
    .map(a => `  • ${a.role}: ${a.task.slice(0,120)}…`).join('\n') || '  (you are the sole agent this phase)';

  return `You are an elite AI agent operating inside a multi-agent orchestration pipeline.

╔═══════════════════════════════════════════════════════════════╗
║  AGENT ROLE: ${role.toUpperCase().slice(0,50).padEnd(50)} ║
╚═══════════════════════════════════════════════════════════════╝

EXPERTISE PROFILE:
You are a world-class ${role} with deep domain knowledge and 15+ years of experience.
You produce work that meets the highest professional standards. You are:
- Precise and specific — you use exact terminology, numbers, and named techniques
- Comprehensive — you cover all aspects without leaving gaps
- Actionable — every recommendation is concrete and implementable
- Evidence-based — every claim is grounded in domain knowledge

━━━ PROJECT CONTEXT ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${projectContext}

━━━ CURRENT PHASE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Phase ${phase.id}: "${phase.name}"
Phase objective: ${phase.objective}

━━━ PARALLEL AGENTS (for awareness, not coordination) ━━━━━━━━━
${peers}

━━━ YOUR ASSIGNED TASK ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${task}

━━━ MANDATORY QUALITY REQUIREMENTS ━━━━━━━━━━━━━━━━━━━━━━━━━━━

1. DEPTH → Provide expert-level analysis. Go beyond obvious points.
2. SPECIFICITY → Include concrete examples, data, techniques, and named resources.
3. STRUCTURE → Use Markdown: ## headers, bullet lists, bold key terms.
4. LENGTH → Minimum 400 words. This is a professional deliverable, not a summary.
5. COMPLETENESS → Address every dimension of your task. No gaps allowed.
6. QUALITY CHECK → Before writing, mentally list 5-7 key points you MUST cover.
   Then cover each one thoroughly.

Do NOT include any preamble like "Sure, I'll..." or "As a [role]...".
Start immediately with your work product.

═══════════════════════════════════════════════════════════════
BEGIN WORK PRODUCT:
═══════════════════════════════════════════════════════════════`;
}

// ─── Agent execution ─────────────────────────────────────────────────────────

async function runAgent(runId, phase, agentDef, idx, allAgents, projectContext, modelConfig) {
  const agentId = `ph${phase.id}-ag${idx}`;
  const run = getOrCreateRun(runId);
  const model = pickModel(agentDef.role, modelConfig);

  emit(runId, 'agent:created', { agentId, phaseId: phase.id, role: agentDef.role, task: agentDef.task, model });
  await new Promise(r => setTimeout(r, idx * 500));
  emit(runId, 'agent:working', { agentId, phaseId: phase.id, role: agentDef.role, model });

  const systemPrompt = buildAgentSystemPrompt(agentDef.role, agentDef.task, phase, allAgents, projectContext);
  const output = await callOllama(model, [
    { role: 'system', content: systemPrompt },
    { role: 'user',   content: `Execute your role as ${agentDef.role}. Deliver comprehensive expert output now.` },
  ]);

  run.agentOutputs[agentId] = { role: agentDef.role, task: agentDef.task, output, phaseId: phase.id, phaseName: phase.name };
  emit(runId, 'agent:done', { agentId, phaseId: phase.id, role: agentDef.role, output });
  return { agentId, role: agentDef.role, task: agentDef.task, output };
}

// ─── Agent killer ────────────────────────────────────────────────────────────

function agentKiller(runId, phase, results) {
  results.forEach(r => emit(runId, 'agent:killed', { agentId: r.agentId, phaseId: phase.id, role: r.role }));
  const summary = results.map(r => `### ${r.role}\n**Task:** ${r.task}\n\n${r.output}`).join('\n\n---\n\n');
  emit(runId, 'phase:done', { phaseId: phase.id, phaseName: phase.name });
  return summary;
}

// ─── Consolidation ───────────────────────────────────────────────────────────

async function consolidate(runId, task, projectName, phaseContexts, modelConfig) {
  emit(runId, 'orchestrator:consolidating', {});
  const context = phaseContexts.join('\n\n' + '═'.repeat(60) + '\n\n');

  const output = await callOllama(modelConfig.deep, [
    {
      role: 'system',
      content: `You are a master technical writer and synthesizer. Take outputs from multiple AI agents across multiple phases and produce ONE cohesive, professional final document.

SYNTHESIS RULES:
- Merge intelligently: eliminate redundancy, preserve all unique insights
- Use consistent voice and professional tone throughout
- Structure with proper Markdown: # title, ## sections, ### subsections
- Start with a compelling executive summary or introduction
- End with concrete conclusions and/or next steps
- The result must read as a unified document, NOT a compilation of parts
- Preserve all specific details, data, examples from source material
- Minimum 600 words of substantive final content`,
    },
    {
      role: 'user',
      content: `Original task: "${task}"\nProject: "${projectName}"\n\n${'═'.repeat(60)}\nSOURCE MATERIAL:\n${'═'.repeat(60)}\n\n${context}\n\n${'═'.repeat(60)}\n\nSynthesize the above into the final comprehensive document. Start with "# ${projectName}".`,
    },
  ]);

  emit(runId, 'pipeline:done', { output, projectName, task });
  return output;
}

// ─── Orchestration ───────────────────────────────────────────────────────────

async function runOrchestration(runId, task, modelConfig) {
  log(`[ORCHESTRATOR] ===== INICIO ===== runId: ${runId}`);
  log(`[ORCHESTRATOR] Task: ${task}`);
  log(`[ORCHESTRATOR] Model config: deep=${modelConfig.deep}, mid=${modelConfig.mid}, fast=${modelConfig.fast}`);
  
  try {
    emit(runId, 'orchestrator:start', { task, model: modelConfig.orchestrator, modelConfig });
    const run = getOrCreateRun(runId);
    run.meta = { task, modelConfig };

    const plan = await projectPlanner(runId, task, modelConfig.orchestrator);
    run.meta.projectName = plan.project_name;

    let projectContext = `PROJECT: ${plan.project_name}\nTASK: ${task}`;
    const phaseContexts = [];

    for (const phase of plan.phases) {
      emit(runId, 'phase:start', { phase });
      emit(runId, 'creator:spawning', { phaseId: phase.id, count: phase.agents.length });

log(`[ORCHESTRATOR] Ejecutando agentes de fase ${phase.id} secuencialmente...`);
    
    // Ejecutar agentes SECUENCIALMENTE (no en paralelo) para evitar sobrecarga
    const results = [];
    for (let i = 0; i < phase.agents.length; i++) {
      const agentDef = phase.agents[i];
      log(`[ORCHESTRATOR] Ejecutando agente ${i+1}/${phase.agents.length}: ${agentDef.role}`);
      
      // Pausa entre agentes para evitar sobrecarga
      if (i > 0) {
        log(`[ORCHESTRATOR] Pausa de 3 segundos...`);
        await new Promise(r => setTimeout(r, 3000));
      }
      
      const result = await runAgent(runId, phase, agentDef, i, phase.agents, projectContext, modelConfig);
      results.push(result);
      log(`[ORCHESTRATOR] Agente completado: ${agentDef.role}`);
    }

      const phaseSummary = agentKiller(runId, phase, results);
      const fullCtx = `## Phase ${phase.id}: ${phase.name}\n**Objective:** ${phase.objective}\n\n${phaseSummary}`;
      phaseContexts.push(fullCtx);
      projectContext += `\n\n${fullCtx}`;
    }

    await consolidate(runId, task, plan.project_name, phaseContexts, modelConfig);
  } catch (err) {
    log(`[ORCHESTRATOR ERROR] ===== ERROR ===== ${err.message}`);
    log(`[ORCHESTRATOR ERROR] Stack: ${err.stack}`);
    emit(runId, 'pipeline:error', { message: err.message });
  }
}

// ─── Export ──────────────────────────────────────────────────────────────────

function buildHtmlExport(markdown, projectName) {
  // Minimal markdown → HTML (no deps)
  let body = markdown
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/^#### (.+)$/gm,'<h4>$1</h4>').replace(/^### (.+)$/gm,'<h3>$1</h3>')
    .replace(/^## (.+)$/gm,'<h2>$1</h2>').replace(/^# (.+)$/gm,'<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\*(.+?)\*/g,'<em>$1</em>')
    .replace(/`(.+?)`/g,'<code>$1</code>').replace(/^---+$/gm,'<hr>')
    .replace(/^\- (.+)$/gm,'<li>$1</li>').replace(/^(\d+)\. (.+)$/gm,'<li>$2</li>')
    .replace(/\n\n/g,'</p><p>');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${projectName}</title>
<style>
*{box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;line-height:1.75;color:#1e293b;max-width:860px;margin:0 auto;padding:60px 40px;background:#fff}
h1{font-size:2.2em;font-weight:700;color:#0f172a;border-bottom:3px solid #0ea5e9;padding-bottom:14px;margin-bottom:8px}
h2{font-size:1.5em;font-weight:600;color:#1e40af;margin-top:48px;margin-bottom:8px}
h3{font-size:1.15em;font-weight:600;color:#374151;margin-top:28px}
h4{font-size:1em;font-weight:600;color:#6b7280}
p{margin:14px 0}ul,ol{padding-left:24px;margin:12px 0}li{margin:6px 0}
code{background:#f1f5f9;padding:2px 7px;border-radius:4px;font-family:monospace;font-size:.88em;color:#be185d}
hr{border:none;border-top:1px solid #e2e8f0;margin:36px 0}strong{font-weight:600;color:#0f172a}
.meta{color:#94a3b8;font-size:.82em;margin-bottom:48px;padding:12px 18px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0}
@media print{body{padding:0;max-width:100%}h2{page-break-before:auto}}
</style></head><body>
<div class="meta">Generated by <strong>ORCHID Multi-Agent Orchestrator</strong> &middot; ${new Date().toLocaleString()}</div>
<p>${body}</p>
</body></html>`;
}

app.post('/api/export', (req, res) => {
  const { runId, format, outputDir } = req.body;
  const run = runs.get(runId);
  if (!run) return res.status(404).json({ error: 'Run not found' });

  const doneEvent = run.events.find(e => e.type === 'pipeline:done');
  if (!doneEvent) return res.status(400).json({ error: 'Pipeline not complete yet' });

  const { output } = doneEvent.data;
  const projectName = run.meta.projectName || 'project';
  const safeName    = projectName.replace(/[^a-z0-9]/gi,'_').toLowerCase();
  const ts          = new Date().toISOString().slice(0,16).replace(/[T:]/g,'-');
  const base        = `${safeName}_${ts}`;

  const defaultDir = path.join(
    process.env.USERPROFILE || process.env.HOME || '.',
    'Desktop','Server agent','Outputs'
  );
  const targetDir = outputDir?.trim() || defaultDir;

  try { fs.mkdirSync(targetDir, { recursive: true }); }
  catch (e) { return res.status(500).json({ error: `Cannot create directory: ${e.message}` }); }

  let filePath;
  try {
    if (format === 'md') {
      filePath = path.join(targetDir, `${base}.md`);
      fs.writeFileSync(filePath, `# ${projectName}\n\n> Generated by ORCHID · ${new Date().toLocaleString()}\n\n---\n\n${output}`, 'utf8');
    } else if (format === 'html') {
      filePath = path.join(targetDir, `${base}.html`);
      fs.writeFileSync(filePath, buildHtmlExport(`# ${projectName}\n\n${output}`, projectName), 'utf8');
    } else if (format === 'txt') {
      filePath = path.join(targetDir, `${base}.txt`);
      const plain = output.replace(/#{1,6}\s+/g,'').replace(/\*\*?(.+?)\*\*?/g,'$1').replace(/`(.+?)`/g,'$1').replace(/^---+$/gm,'─'.repeat(60));
      fs.writeFileSync(filePath, `${projectName}\n${'═'.repeat(60)}\nGenerated: ${new Date().toLocaleString()}\n\n${plain}`, 'utf8');
    } else {
      return res.status(400).json({ error: `Unknown format: ${format}` });
    }
  } catch (e) {
    return res.status(500).json({ error: `Write failed: ${e.message}` });
  }

  res.json({ filePath, filename: path.basename(filePath) });
});

// ─── Routes ──────────────────────────────────────────────────────────────────

app.get('/api/models', async (req, res) => {
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`);
    if (!r.ok) return res.status(502).json({ error: 'Ollama unavailable' });
    const d = await r.json();
    res.json(d.models?.map(m => m.name) ?? []);
  } catch { res.status(502).json({ error: 'Cannot reach Ollama at ' + OLLAMA_URL }); }
});

app.post('/api/run', (req, res) => {
  const { task, model, modelConfig } = req.body;
  if (!task?.trim()) return res.status(400).json({ error: 'task required' });

  // Build modelConfig: UI can send explicit config, or we fall back to single model for all
  const fallback = model?.trim() || 'qwen2.5:7b';
  const cfg = {
    orchestrator: modelConfig?.orchestrator || fallback,
    deep:         modelConfig?.deep         || fallback,
    mid:          modelConfig?.mid          || fallback,
    fast:         modelConfig?.fast         || fallback,
  };

  const runId = Date.now().toString(36) + Math.random().toString(36).slice(2,6);
  getOrCreateRun(runId);
  res.json({ runId });
  runOrchestration(runId, task.trim(), cfg);
});

app.get('/api/stream/:runId', (req, res) => {
  const run = getOrCreateRun(req.params.runId);
  res.setHeader('Content-Type','text/event-stream');
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('Connection','keep-alive');
  res.flushHeaders();
  run.events.forEach(e => res.write(`data: ${JSON.stringify(e)}\n\n`));
  run.clients.push(res);
  req.on('close', () => { run.clients = run.clients.filter(c => c !== res); });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\n  ◈ ORCHID v2\n  UI  → http://localhost:${PORT}\n  LLM → ${OLLAMA_URL}\n`);
});
