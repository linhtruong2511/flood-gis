// Backend that drives Claude Code in headless mode (`claude -p`) instead of calling
// the API directly. Claude Code runs the agent loop and the tools; this module owns
// everything around it: process lifecycle, session continuity, permission policy,
// event parsing, logging.
//
// Wire format: `--output-format stream-json --verbose --include-partial-messages`
// emits one JSON object per line (system/init, stream_event, assistant, user, result...).

const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// `claude` on Windows is usually an npm shim (claude.cmd). Node refuses to spawn .cmd
// without a shell, and a shell mangles quoting, so find the real claude.exe instead.
function resolveClaudeBin() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform !== "win32") return "claude";
  try {
    const lines = execFileSync("where", ["claude"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      if (line.toLowerCase().endsWith(".exe")) return line;
      const exe = path.join(path.dirname(line), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
      if (fs.existsSync(exe)) return exe;
    }
  } catch {
    // fall through
  }
  throw new Error("Could not locate claude.exe. Set CLAUDE_BIN to its full path.");
}

class ClaudeSession {
  /**
   * @param {object} opts
   * @param {string}   opts.cwd             working directory for Claude Code
   * @param {string}   [opts.permissionMode] acceptEdits | manual | plan | bypassPermissions | ...
   * @param {string[]} [opts.allowedTools]  e.g. ["Read", "Bash(git status)"]
   * @param {string[]} [opts.disallowedTools] always denied, e.g. ["Bash(rm *)"]
   * @param {object}   [opts.jsonSchema]     forces the final reply to match this JSON Schema (-> result.structuredOutput)
   * @param {string}   [opts.systemPrompt]  REPLACES the default system prompt (use with care)
   * @param {string}   [opts.model]
   * @param {string}   [opts.effort]
   * @param {number}   [opts.maxBudgetUsd]
   * @param {string}   [opts.appendSystemPrompt]
   * @param {string}   [opts.logDir]        if set, raw events are appended to <logDir>/<session>.jsonl
   */
  constructor(opts) {
    this.opts = opts;
    this.bin = resolveClaudeBin();
    this.child = null;
    this.reset();
  }

  reset() {
    this.sessionId = crypto.randomUUID();
    this.started = false; // true once Claude Code has persisted the session (so --resume works)
    this.overrides = {};
  }

  setOverrides(overrides = {}) {
    this.overrides = overrides ?? {};
  }

  interrupt() {
    if (this.child) this.child.kill();
  }

  buildArgs() {
    const o = this.opts;
    const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
    args.push(...(this.started ? ["--resume", this.sessionId] : ["--session-id", this.sessionId]));
    if (o.permissionMode) args.push("--permission-mode", o.permissionMode);
    if (o.allowedTools?.length) args.push("--allowedTools", ...o.allowedTools);
    if (o.disallowedTools?.length) args.push("--disallowedTools", ...o.disallowedTools);
    if (o.jsonSchema) args.push("--json-schema", JSON.stringify(o.jsonSchema));
    const model = this.overrides.model ?? o.model;
    const effort = this.overrides.effort ?? o.effort;
    if (model) args.push("--model", model);
    if (effort) args.push("--effort", effort);
    if (o.maxBudgetUsd) args.push("--max-budget-usd", String(o.maxBudgetUsd));
    if (o.systemPrompt) args.push("--system-prompt", o.systemPrompt); // replaces Claude Code's default prompt
    if (o.appendSystemPrompt) args.push("--append-system-prompt", o.appendSystemPrompt);
    return args; // the prompt itself goes via stdin, so variadic flags can't swallow it
  }

  /**
   * Run one turn.
   * @param {string} prompt
   * @param {{ onText?: (s: string) => void,
   *           onToolUse?: (t: {id: string, name: string, input: any}) => void,
   *           onToolError?: (text: string) => void }} ui
   * @returns {Promise<{text: string, structuredOutput: object|null, sessionId: string, isError: boolean, subtype: string, costUsd: number,
   *                    turns: number, denials: any[]}>}
   */
  run(prompt, ui = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, this.buildArgs(), {
        cwd: this.opts.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      this.child = child;

      let logStream = null;
      if (this.opts.logDir) {
        fs.mkdirSync(this.opts.logDir, { recursive: true });
        logStream = fs.createWriteStream(path.join(this.opts.logDir, `${this.sessionId}.jsonl`), { flags: "a" });
      }

      let buf = "";
      let stderr = "";
      let result = null;
      let streamedText = false;
      const seenTools = new Set();

      const handleEvent = (e) => {
        if (e.session_id && !this.started && e.type === "system") this.started = true;

        switch (e.type) {
          case "stream_event": {
            if (e.parent_tool_use_id) break; // ignore subagent chatter
            const d = e.event?.delta;
            if (e.event?.type === "content_block_delta" && d?.type === "text_delta") {
              streamedText = true;
              ui.onText?.(d.text);
            }
            break;
          }
          case "assistant": {
            if (e.parent_tool_use_id) break;
            for (const b of e.message?.content ?? []) {
              if (b.type === "tool_use" && !seenTools.has(b.id)) {
                seenTools.add(b.id);
                ui.onToolUse?.({ id: b.id, name: b.name, input: b.input });
              }
            }
            break;
          }
          case "user": {
            for (const b of e.message?.content ?? []) {
              if (b?.type === "tool_result" && b.is_error) {
                const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
                ui.onToolError?.(text);
              }
            }
            break;
          }
          case "result": {
            result = {
              text: typeof e.result === "string" ? e.result : "",
              structuredOutput: e.structured_output ?? null,
              sessionId: e.session_id ?? this.sessionId,
              isError: Boolean(e.is_error),
              subtype: e.subtype,
              costUsd: e.total_cost_usd ?? 0,
              turns: e.num_turns ?? 0,
              denials: e.permission_denials ?? [],
              streamedText,
              usage: e.usage ?? null,
            };
            break;
          }
          default:
            break;
        }
      };

      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          logStream?.write(line + "\n");
          try {
            handleEvent(JSON.parse(line));
          } catch {
            // non-JSON noise on stdout: ignore
          }
        }
      });
      child.stderr.on("data", (d) => (stderr += d.toString("utf8")));

      child.on("error", (err) => {
        this.child = null;
        logStream?.end();
        reject(err);
      });
      child.on("close", (code, signal) => {
        this.child = null;
        logStream?.end();
        if (result) return resolve(result);
        if (signal) return resolve({ text: "", structuredOutput: null, sessionId: this.sessionId, isError: true, subtype: "interrupted", costUsd: 0, turns: 0, denials: [], streamedText });
        reject(new Error(`claude exited with code ${code} without a result.\n${stderr.trim()}`));
      });

      child.stdin.end(prompt);
    });
  }
}

module.exports = { ClaudeSession };
