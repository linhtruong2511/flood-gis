// Project-agnostic sensor runner and glob matcher.
// All sensor definitions, file globs, and off-limits patterns come from config.js / tasks.json.

const path = require("path");
const { spawnSync } = require("child_process");

/** Convert a simple glob pattern (*, **, ?) into a RegExp matching POSIX-style relative paths. */
function globToRegExp(pattern) {
  const norm = String(pattern).replace(/\\/g, "/").replace(/^\.\//, "");
  let re = "^";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        if (norm[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      re += "\\" + ch;
    } else {
      re += ch;
    }
  }
  re += "$";
  return new RegExp(re);
}

function globMatch(filePath, pattern) {
  const norm = String(filePath).replace(/\\/g, "/").replace(/^\.\//, "");
  return globToRegExp(pattern).test(norm);
}

function matchesAny(filePath, patterns = []) {
  return patterns.some((p) => globMatch(filePath, p));
}

function collectChangedFiles(observed) {
  if (!observed) return [];
  return [...(observed.created ?? []), ...(observed.modified ?? []), ...(observed.deleted ?? [])];
}

function shouldRunSensor(sensor, { changedFiles, task }) {
  if (Array.isArray(task?.sensors)) {
    return task.sensors.includes(sensor.name);
  }
  const when = sensor.when ?? "always";
  if (when === "always") return true;
  if (when === "any_changed") return changedFiles.length > 0;
  if (when && Array.isArray(when.paths)) {
    return changedFiles.some((f) => matchesAny(f, when.paths));
  }
  return false;
}

function runOffLimitsSensor(sensor, { changedFiles }) {
  const patterns = sensor.patterns ?? [];
  const violations = changedFiles.filter((f) => matchesAny(f, patterns));
  if (violations.length === 0) {
    return {
      name: sensor.name,
      type: "off_limits",
      ok: true,
      action: "done",
      output_tail: "No off-limits files modified.",
    };
  }
  return {
    name: sensor.name,
    type: "off_limits",
    ok: false,
    action: sensor.onFail ?? "retry",
    violations,
    output_tail: `Modified off-limits paths: ${violations.join(", ")}`,
  };
}

function runDiffSanitySensor(sensor, { changedFiles, task }) {
  if (task?.allow_no_changes || changedFiles.length > 0) {
    return {
      name: sensor.name,
      type: "diff_sanity",
      ok: true,
      action: "done",
      output_tail: `${changedFiles.length} workspace file(s) changed.`,
    };
  }
  return {
    name: sensor.name,
    type: "diff_sanity",
    ok: false,
    action: sensor.onFail ?? "retry",
    output_tail: "No source files were created, modified, or deleted.",
  };
}

function runCommandSensor(sensor, { workspace }) {
  const cwd = sensor.cwd ? path.resolve(workspace, sensor.cwd) : workspace;
  const started = Date.now();
  const proc = spawnSync(sensor.command, {
    cwd,
    shell: true,
    encoding: "utf8",
    timeout: sensor.timeoutMs ?? 300_000,
  });
  const durationMs = Date.now() - started;
  const combined = `${proc.stdout ?? ""}${proc.stderr ?? ""}`.trim();
  const tail = combined.slice(-2000);
  const ok = !proc.error && proc.status === 0;
  const errorMsg = proc.error ? proc.error.message : tail;

  return {
    name: sensor.name,
    type: "command",
    command: sensor.command,
    exit_code: proc.status ?? (proc.error ? 1 : 0),
    duration_ms: durationMs,
    ok,
    action: ok ? "done" : (sensor.onFail ?? "retry"),
    output_tail: errorMsg || (ok ? "ok" : `exited with code ${proc.status}`),
  };
}

function formatFeedback(failedResults) {
  return failedResults
    .map((r) => {
      const header = r.command
        ? `[sensor:${r.name}] \`${r.command}\` failed (exit ${r.exit_code}):`
        : `[sensor:${r.name}] failed:`;
      return `${header}\n${r.output_tail}`;
    })
    .join("\n\n");
}

/**
 * Execute configured sensors + optional task/CLI verify commands independently of the agent.
 */
function runSensors({ workspace, sensorsConfig = [], task, observed, cliVerify }) {
  const changedFiles = collectChangedFiles(observed);
  const activeSensors = [...sensorsConfig];

  const extraCmd = cliVerify ?? task?.verify;
  if (extraCmd) {
    activeSensors.push({
      name: "verify-cmd",
      type: "command",
      command: extraCmd,
      when: "always",
      onFail: "retry",
    });
  }

  const results = [];
  for (const sensor of activeSensors) {
    if (!shouldRunSensor(sensor, { changedFiles, task })) continue;

    let res;
    if (sensor.type === "off_limits") {
      res = runOffLimitsSensor(sensor, { changedFiles });
    } else if (sensor.type === "diff_sanity") {
      res = runDiffSanitySensor(sensor, { changedFiles, task });
    } else if (sensor.type === "command") {
      res = runCommandSensor(sensor, { workspace });
    } else {
      throw new Error(`Unknown sensor type "${sensor.type}" for sensor "${sensor.name}"`);
    }

    results.push(res);

    // Stop early if an infrastructure/blocking sensor fails (e.g. Docker daemon down).
    if (!res.ok && res.action === "block") {
      return {
        ok: false,
        action: "block",
        results,
        feedback: formatFeedback([res]),
      };
    }
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) {
    return { ok: true, action: "done", results, feedback: "" };
  }

  const hasBlock = failed.some((r) => r.action === "block");
  return {
    ok: false,
    action: hasBlock ? "block" : "retry",
    results,
    feedback: formatFeedback(failed),
  };
}

module.exports = { globMatch, matchesAny, runSensors };
