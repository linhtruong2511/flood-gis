#!/usr/bin/env node
// Portable local web UI server for .harness/ (zero external dependencies).
// Reads config.js, tasks.json, task_runs.json, and logs/*.jsonl from the current .harness folder.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, execFileSync, spawnSync } = require("child_process");
const config = require("./config");

const here = (p) => path.resolve(__dirname, p);
const workspace = here(config.workspace ?? "..");
const tasksFile = here(config.tasksFile ?? "tasks.json");
const runsFile = here(config.runsFile ?? "task_runs.json");
const logsRoot = here("logs");
const uiHtmlFile = here(path.join("ui", "index.html"));

function parsePort(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1]) return Number(argv[i + 1]);
  }
  return Number(process.env.HARNESS_UI_PORT || 4310);
}

const PORT = parsePort(process.argv.slice(2));
const HOST = "127.0.0.1";

function safeReadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function resolveLogFile(relOrFullPath) {
  if (!relOrFullPath || typeof relOrFullPath !== "string") return null;
  const candidate = path.isAbsolute(relOrFullPath)
    ? path.resolve(relOrFullPath)
    : path.resolve(workspace, relOrFullPath);
  if (!candidate.startsWith(logsRoot + path.sep) || !candidate.endsWith(".jsonl")) return null;
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

function findLogForRun(run) {
  const created = run?.observed_changes?.created ?? [];
  for (const p of created) {
    if (p.endsWith(".jsonl")) {
      const resolved = resolveLogFile(p);
      if (resolved) return resolved;
    }
  }
  if (!fs.existsSync(logsRoot) || !run?.session_id) return null;
  const sid = `${run.session_id}.jsonl`;
  for (const dir of fs.readdirSync(logsRoot, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const candidate = path.join(logsRoot, dir.name, sid);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function parseJsonlTrace(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const steps = [];
  let init = null;
  let result = null;
  let agentKind = "unknown";
  const stepMap = new Map();

  for (const line of lines) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }

    // Agy CLI stream-json format
    if (ev.event === "init") {
      agentKind = "agy";
      init = ev.init ?? null;
    } else if (ev.event === "step_update") {
      agentKind = "agy";
      const su = ev.step_update ?? {};
      const idx = su.step_index ?? steps.length;
      if (su.step_type === "user_input") {
        steps.push({ index: idx, type: "user_input", state: su.state });
      } else if (su.step_type === "tool") {
        const key = `tool:${idx}`;
        const existing = stepMap.get(key) ?? {
          index: idx,
          type: "tool",
          tool_name: su.tool_name ?? su.tool_call?.name ?? "unknown",
          parameters: su.tool_info?.parameters ?? su.tool_input ?? su.input ?? {},
          state: su.state,
          duration_seconds: null,
          output: null,
          error: null,
        };
        existing.state = su.state ?? existing.state;
        if (su.duration_seconds != null) existing.duration_seconds = su.duration_seconds;
        if (su.tool_info?.parameters) existing.parameters = su.tool_info.parameters;
        if (su.tool_info?.output != null) existing.output = su.tool_info.output;
        if (su.error) existing.error = su.error;
        if (!stepMap.has(key)) {
          stepMap.set(key, existing);
          steps.push(existing);
        }
      } else if (su.step_type === "agent_response") {
        const key = `resp:${idx}`;
        const existing = stepMap.get(key) ?? {
          index: idx,
          type: "agent_response",
          state: su.state,
          duration_seconds: null,
          usage: null,
          text: "",
        };
        existing.state = su.state ?? existing.state;
        if (typeof su.text_delta === "string") existing.text += su.text_delta;
        if (su.duration_seconds != null) existing.duration_seconds = su.duration_seconds;
        if (su.usage) existing.usage = su.usage;
        if (!stepMap.has(key)) {
          stepMap.set(key, existing);
          steps.push(existing);
        }
      } else if (su.step_type === "finish") {
        steps.push({
          index: idx,
          type: "finish",
          state: su.state,
          duration_seconds: su.duration_seconds ?? null,
        });
      }
    } else if (ev.event === "result") {
      agentKind = "agy";
      result = ev.result ?? ev;
    } else if (ev.type === "system") {
      // Claude Code stream-json format
      agentKind = "claude";
      init = ev;
    } else if (ev.type === "assistant") {
      agentKind = "claude";
      for (const b of ev.message?.content ?? []) {
        if (b.type === "tool_use") {
          steps.push({
            index: steps.length,
            type: "tool",
            tool_name: b.name,
            parameters: b.input ?? {},
            state: "DONE",
            duration_seconds: null,
            output: null,
            error: null,
          });
        } else if (b.type === "text" && b.text) {
          steps.push({
            index: steps.length,
            type: "agent_response",
            state: "DONE",
            text: b.text,
            duration_seconds: null,
            usage: null,
          });
        }
      }
    } else if (ev.type === "result") {
      agentKind = "claude";
      result = ev;
    }
  }

  return {
    agentKind,
    init: init ? { permission_mode: init.permission_mode, toolsCount: init.tools?.length ?? 0 } : null,
    steps,
    result: result
      ? {
          status: result.status ?? (result.is_error ? "ERROR" : "SUCCESS"),
          duration_seconds: result.duration_seconds ?? null,
          usage: result.usage ?? null,
        }
      : null,
  };
}

function findNewestLogFile() {
  if (!fs.existsSync(logsRoot)) return null;
  let newest = null;
  for (const dir of fs.readdirSync(logsRoot, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const fullDir = path.join(logsRoot, dir.name);
    for (const f of fs.readdirSync(fullDir, { withFileTypes: true })) {
      if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
      const full = path.join(fullDir, f.name);
      const stat = fs.statSync(full);
      if (!newest || stat.mtimeMs > newest.mtimeMs) {
        newest = { path: full, rel: path.relative(workspace, full).split(path.sep).join("/"), mtimeMs: stat.mtimeMs };
      }
    }
  }
  return newest;
}

function getGitInfo() {
  try {
    const branch = execFileSync("git", ["branch", "--show-current"], { cwd: workspace, encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: workspace, encoding: "utf8" })
      .split(/\r?\n/)
      .filter(Boolean);
    return { branch: branch || "(detached)", dirtyCount: status.length };
  } catch {
    return { branch: "-", dirtyCount: 0 };
  }
}

// --- Managed runner state --------------------------------------------------
let activeChild = null;
let runnerState = { mode: "idle", only: null, startedAt: null, pid: null };
const consoleBuffer = [];
const sseClients = new Set();

function pushConsole(text, stream = "stdout") {
  const entry = { ts: new Date().toISOString(), stream, text };
  consoleBuffer.push(entry);
  if (consoleBuffer.length > 400) consoleBuffer.shift();
  broadcastSse("console", entry);
}

function broadcastSse(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function detectExternalActivity(tasks) {
  if (activeChild) return null;
  const newest = findNewestLogFile();
  if (!newest) return null;
  const ageMs = Date.now() - newest.mtimeMs;
  if (ageMs > 180_000) return null;
  const trace = parseJsonlTrace(newest.path);
  if (trace.result) return null;
  const pendingWithBase = tasks.find((t) => t.status === "pending" && t.base_commit);
  return {
    mode: "external",
    only: pendingWithBase?.id ?? null,
    startedAt: new Date(newest.mtimeMs).toISOString(),
    activeLogRel: newest.rel,
  };
}

function buildState() {
  const tasksData = safeReadJson(tasksFile, { tasks: [] });
  const runsData = safeReadJson(runsFile, { runs: [] });
  const tasks = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
  const rawRuns = Array.isArray(runsData.runs) ? runsData.runs : [];

  const runs = rawRuns.map((r) => {
    const logPath = findLogForRun(r);
    const logRel = logPath ? path.relative(workspace, logPath).split(path.sep).join("/") : null;
    let usage = r.usage ?? null;
    if (!usage && logPath) {
      const trace = parseJsonlTrace(logPath);
      usage = trace.result?.usage ?? null;
    }
    return { ...r, usage, log_path: logRel };
  });

  const totalUsage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0 };
  let totalDurationS = 0;
  for (const r of runs) {
    totalDurationS += r.duration_s ?? 0;
    if (r.usage) {
      totalUsage.input_tokens += r.usage.input_tokens ?? 0;
      totalUsage.output_tokens += r.usage.output_tokens ?? 0;
      totalUsage.thinking_tokens += r.usage.thinking_tokens ?? 0;
      totalUsage.cache_read_tokens += r.usage.cache_read_tokens ?? 0;
    }
  }

  const external = detectExternalActivity(tasks);
  const newestLog = findNewestLogFile();
  const effectiveRunner = activeChild
    ? { ...runnerState, activeLogRel: newestLog?.rel ?? null }
    : external ?? { mode: "idle", only: null, startedAt: null, pid: null, activeLogRel: newestLog?.rel ?? null };

  const counts = {
    total: tasks.length,
    done: tasks.filter((t) => t.status === "done").length,
    pending: tasks.filter((t) => t.status === "pending").length,
    blocked: tasks.filter((t) => t.status === "blocked").length,
  };

  return {
    projectName: path.basename(workspace),
    config: {
      agent: config.agent ?? "claude",
      codeOnly: Boolean(config.agentPolicy?.codeOnly),
      maxAttempts: config.maxAttempts ?? 3,
      sensors: (config.sensors ?? []).map((s) => ({
        name: s.name,
        type: s.type,
        when: s.when ?? "always",
        onFail: s.onFail ?? "retry",
        command: s.command ?? null,
      })),
    },
    git: getGitInfo(),
    runner: effectiveRunner,
    summary: { ...counts, totalDurationS, totalUsage },
    tasks,
    runs,
    console: consoleBuffer.slice(-150),
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 1024 * 1024) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  try {
    if (req.method === "GET" && url.pathname === "/") {
      const html = fs.readFileSync(uiHtmlFile, "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      return sendJson(res, 200, buildState());
    }

    if (req.method === "GET" && url.pathname === "/api/log") {
      const logRel = url.searchParams.get("path");
      const full = resolveLogFile(logRel);
      if (!full) return sendJson(res, 404, { error: "Log file not found" });
      const trace = parseJsonlTrace(full);
      const forbiddenSet = new Set(config.agentPolicy?.forbiddenTools ?? []);
      trace.steps = trace.steps.map((s) =>
        s.type === "tool" ? { ...s, isForbidden: forbiddenSet.has(s.tool_name) } : s,
      );
      return sendJson(res, 200, { path: logRel, ...trace });
    }

    if (req.method === "GET" && url.pathname === "/api/diff") {
      const base = url.searchParams.get("base");
      const commit = url.searchParams.get("commit");
      const hashRe = /^[0-9a-f]{7,40}$/i;
      if (!commit || !hashRe.test(commit) || (base && !hashRe.test(base))) {
        return sendJson(res, 400, { error: "Invalid commit hash" });
      }
      const args = base ? ["diff", "--stat", `${base}..${commit}`] : ["show", "--stat", "--format=", commit];
      const patchArgs = base ? ["diff", `${base}..${commit}`] : ["show", "--format=", commit];
      const stat = execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
      let patch = execFileSync("git", patchArgs, { cwd: workspace, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
      const truncated = patch.length > 80_000;
      if (truncated) patch = patch.slice(0, 80_000) + "\n\n... (diff truncated at 80KB)";
      return sendJson(res, 200, { stat, patch, truncated });
    }

    if (req.method === "GET" && url.pathname === "/api/live") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`event: state\ndata: ${JSON.stringify(buildState())}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/runner/start") {
      const state = buildState();
      if (activeChild || state.runner.mode === "external") {
        return sendJson(res, 409, { error: "A harness runner is already active." });
      }
      const body = await readBody(req);
      const args = [here("run.js")];
      if (body.only) {
        if (!/^[A-Za-z0-9_-]+$/.test(body.only)) {
          return sendJson(res, 400, { error: "Invalid task id" });
        }
        args.push("--only", body.only);
      }
      consoleBuffer.length = 0;
      const child = spawn(process.execPath, args, {
        cwd: workspace,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      activeChild = child;
      runnerState = { mode: "ui", only: body.only ?? null, startedAt: new Date().toISOString(), pid: child.pid };
      broadcastSse("state", buildState());

      child.stdout.on("data", (d) => pushConsole(d.toString("utf8"), "stdout"));
      child.stderr.on("data", (d) => pushConsole(d.toString("utf8"), "stderr"));
      child.on("close", (code) => {
        pushConsole(`\n[runner exited with code ${code}]\n`, "system");
        activeChild = null;
        runnerState = { mode: "idle", only: null, startedAt: null, pid: null };
        broadcastSse("state", buildState());
      });
      return sendJson(res, 200, { ok: true, pid: child.pid });
    }

    if (req.method === "POST" && url.pathname === "/api/runner/stop") {
      if (!activeChild) return sendJson(res, 400, { error: "No UI-managed runner is active." });
      const pid = activeChild.pid;
      activeChild.kill("SIGINT");
      if (process.platform === "win32") {
        setTimeout(() => {
          if (activeChild && activeChild.pid === pid) {
            spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
          }
        }, 1500);
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/task/update") {
      const state = buildState();
      if (activeChild || state.runner.mode === "external") {
        return sendJson(res, 409, { error: "Cannot edit tasks.json while a runner is active." });
      }
      const body = await readBody(req);
      if (!body.id || !/^[A-Za-z0-9_-]+$/.test(body.id)) {
        return sendJson(res, 400, { error: "Invalid task id" });
      }
      const data = safeReadJson(tasksFile, null);
      if (!data || !Array.isArray(data.tasks)) return sendJson(res, 500, { error: "Cannot read tasks.json" });
      const task = data.tasks.find((t) => t.id === body.id);
      if (!task) return sendJson(res, 404, { error: "Task not found" });

      if (body.status !== undefined) {
        if (!["pending", "done", "blocked"].includes(body.status)) {
          return sendJson(res, 400, { error: "Invalid status" });
        }
        task.status = body.status;
        if (body.status === "pending") task.blocked_reason = null;
      }
      if (body.human_notes !== undefined) {
        if (body.human_notes === "" || body.human_notes === null) delete task.human_notes;
        else task.human_notes = String(body.human_notes);
      }
      writeJsonAtomic(tasksFile, data);
      const next = buildState();
      broadcastSse("state", next);
      return sendJson(res, 200, { ok: true, task });
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

// Watch file changes (works whether run.js was launched from UI or external terminal)
let lastFingerprint = "";
setInterval(() => {
  if (sseClients.size === 0) return;
  try {
    const tStat = fs.existsSync(tasksFile) ? fs.statSync(tasksFile).mtimeMs : 0;
    const rStat = fs.existsSync(runsFile) ? fs.statSync(runsFile).mtimeMs : 0;
    const newest = findNewestLogFile();
    const fp = `${tStat}:${rStat}:${newest?.mtimeMs ?? 0}:${Boolean(activeChild)}`;
    if (fp !== lastFingerprint) {
      lastFingerprint = fp;
      broadcastSse("state", buildState());
    }
  } catch {
    // ignore transient read races during atomic rename
  }
}, 1500);

server.listen(PORT, HOST, () => {
  console.log(`Harness UI listening at http://${HOST}:${PORT}`);
  console.log(`Workspace: ${workspace}`);
});
