// Backend that drives Antigravity CLI in headless print mode (`agy --print`).
// Antigravity runs the agent loop and tools; this module owns process lifecycle,
// conversation continuity (--resume), event parsing, and logging.
//
// Wire format: `--output-format stream-json` emits one JSON object per line
// (init, step_update, result).

const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function resolveAgyBin() {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  if (process.platform !== "win32") return "agy";
  try {
    const lines = execFileSync("where", ["agy"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      if (line.toLowerCase().endsWith(".exe")) return line;
    }
    if (lines.length > 0) return lines[0];
  } catch {
    // fall through
  }
  throw new Error("Could not locate agy.exe. Set AGY_BIN to its full path.");
}

function normalizeMode(mode) {
  if (!mode) return undefined;
  const map = {
    acceptEdits: "accept-edits",
    "accept-edits": "accept-edits",
    auto: "auto",
    plan: "plan",
  };
  return map[mode] ?? undefined;
}

class AgySession {
  /**
   * @param {object} opts
   * @param {string}  opts.cwd
   * @param {string}  [opts.mode]                       accept-edits | auto | plan (also accepts acceptEdits)
   * @param {boolean} [opts.dangerouslySkipPermissions]
   * @param {boolean} [opts.sandbox]
   * @param {object}  [opts.jsonSchema]
   * @param {string}  [opts.systemPrompt]
   * @param {string}  [opts.appendSystemPrompt]
   * @param {string}  [opts.model]
   * @param {string}  [opts.effort]
   * @param {string}  [opts.logDir]
   */
  constructor(opts) {
    this.opts = opts;
    this.bin = resolveAgyBin();
    this.child = null;
    this.reset();
  }

  reset() {
    this.sessionId = crypto.randomUUID();
    this.conversationId = null;
    this.started = false;
    this.overrides = {};
  }

  setOverrides(overrides = {}) {
    this.overrides = overrides ?? {};
  }

  interrupt() {
    if (this.child) this.child.kill();
  }

  buildArgs(prompt) {
    const o = this.opts;
    const args = ["--output-format", "stream-json"];
    if (this.started && this.conversationId) {
      args.push("--resume", this.conversationId);
    }
    const mode = normalizeMode(o.mode);
    if (mode) args.push("--mode", mode);
    if (o.dangerouslySkipPermissions) args.push("--dangerously-skip-permissions");
    if (o.sandbox) args.push("--sandbox");
    if (o.jsonSchema) args.push("--json-schema", JSON.stringify(o.jsonSchema));
    const model = this.overrides.model ?? o.model;
    const effort = this.overrides.effort ?? o.effort;
    if (model) args.push("--model", model);
    if (effort) args.push("--effort", effort);
    args.push("--print", prompt);
    return args;
  }

  /**
   * Run one turn.
   * @param {string} prompt
   * @param {{ onText?: (s: string) => void,
   *           onToolUse?: (t: {id: string, name: string, input: any}) => void,
   *           onToolError?: (text: string) => void }} ui
   */
  run(prompt, ui = {}) {
    return new Promise((resolve, reject) => {
      // agy CLI has no --system-prompt flag, so prepend system instructions on turn 1.
      const sysText = this.opts.systemPrompt || this.opts.appendSystemPrompt;
      const effectivePrompt = !this.started && sysText ? `${sysText}\n\n---\n\n${prompt}` : prompt;

      const child = spawn(this.bin, this.buildArgs(effectivePrompt), {
        cwd: this.opts.cwd,
        stdio: ["ignore", "pipe", "pipe"],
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
      const forbiddenTools = new Set(this.opts.forbiddenTools ?? []);
      const forbiddenCalls = [];

      const captureConversationId = (id) => {
        if (!id) return;
        this.conversationId = id;
        this.sessionId = id;
        this.started = true;
      };

      const handleEvent = (e) => {
        captureConversationId(e.conversation_id ?? e.step_update?.conversation_id ?? e.result?.conversation_id);

        switch (e.event) {
          case "step_update": {
            const su = e.step_update ?? {};
            if (typeof su.text_delta === "string" && su.text_delta.length > 0) {
              streamedText = true;
              ui.onText?.(su.text_delta);
            }
            const toolName = su.tool_name ?? su.tool_call?.name;
            if (toolName) {
              const key = `${su.step_index ?? ""}:${toolName}`;
              if (!seenTools.has(key)) {
                seenTools.add(key);
                const toolInput = su.tool_input ?? su.tool_call?.input ?? su.tool_info?.parameters ?? su.input ?? {};
                ui.onToolUse?.({
                  id: String(su.step_index ?? seenTools.size),
                  name: toolName,
                  input: toolInput,
                });
                if (forbiddenTools.has(toolName)) {
                  forbiddenCalls.push({ tool_name: toolName, tool_input: toolInput });
                }
              }
            }
            if (su.error) {
              const errText = typeof su.error === "string" ? su.error : JSON.stringify(su.error);
              ui.onToolError?.(errText);
            }
            break;
          }
          case "result": {
            const r = e.result ?? e;
            const isError = r.status ? r.status !== "SUCCESS" : Boolean(r.is_error);
            result = {
              text: typeof r.response === "string" ? r.response : "",
              structuredOutput: r.structured_output ?? null,
              sessionId: r.conversation_id ?? this.sessionId,
              isError,
              subtype: r.status ?? (isError ? "error" : "success"),
              costUsd: 0,
              turns: r.num_turns ?? 0,
              denials: forbiddenCalls,
              streamedText,
              usage: r.usage ?? null,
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
        if (signal) {
          return resolve({
            text: "",
            structuredOutput: null,
            sessionId: this.sessionId,
            isError: true,
            subtype: "interrupted",
            costUsd: 0,
            turns: 0,
            denials: [],
            streamedText,
          });
        }
        reject(new Error(`agy exited with code ${code} without a result.\n${stderr.trim()}`));
      });
    });
  }
}

module.exports = { AgySession };
