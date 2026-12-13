#!/usr/bin/env node
// Task runner.
//
//  Step 1  take the next task from tasks.json, combine it with system.md into the prompt
//  Step 2  run the agent; it must reply with JSON (agent-output.schema.json).
//          The runner records the reply in task_runs.json, and marks the task in tasks.json
//  Step 3  done -> next task.   error -> the agent fixes it (up to maxAttempts).
//          Still failing after maxAttempts, or the agent says it needs a human -> task = "blocked", STOP.
//
//   npm start                      run every task that is not done yet
//   npm start -- --dry-run         show the next task and the exact prompts, call nothing
//   npm start -- --only T002       run just that task (also how you retry a blocked one)
//   npm start -- --agent agy       choose coding agent backend (claude | agy)
//   npm start -- --max-attempts 5  override config.maxAttempts
//   npm start -- --verify "npm test"   override config.verify
//   npm start -- --tasks other.json    use another task file
//
//   npm start -- --reset T002      go back to the state BEFORE T002: src/ is restored, T002 and every
//                                  later task become pending again (earlier tasks stay done)
//   npm start -- --reset-all       go back to before the first task
//   (add --yes to skip the confirmation)   Nothing is lost: the current state is saved on a git branch.
//
// Exit code: 0 all done | 1 error | 2 stopped, a human is needed

const fs = require("fs");
const path = require("path");
const readline = require("readline/promises");
const config = require("./config");
const { TaskStore, RunLog, loadSchema } = require("./store");
const { snapshot, diffSnapshots } = require("./snapshot");
const { Checkpoints } = require("./checkpoint");
const { ClaudeSession } = require("./claude-cli");
const { AgySession } = require("./agy-cli");
const { runSensors } = require("./sensors");

// --- args ------------------------------------------------------------------
function parseArgs(argv) {
  const o = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--agent") o.agent = next();
    else if (a === "--only") o.only = next();
    else if (a === "--tasks") o.tasks = path.resolve(next());
    else if (a === "--max-attempts") o.maxAttempts = Number(next());
    else if (a === "--verify") o.verify = next();
    else if (a === "--reset") o.reset = next();
    else if (a === "--reset-all") o.resetAll = true;
    else if (a === "--yes") o.yes = true;
    else throw new Error(`unknown option: ${a}`);
  }
  if (o.maxAttempts !== undefined && !(Number.isInteger(o.maxAttempts) && o.maxAttempts >= 1)) {
    throw new Error("--max-attempts must be an integer >= 1");
  }
  return o;
}

// --- terminal output -------------------------------------------------------
const here = (p) => path.resolve(__dirname, p);
const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;

let atLineStart = true;
function write(s) {
  if (!s) return;
  process.stdout.write(s);
  atLineStart = s.endsWith("\n");
}
function line(s = "") {
  if (!atLineStart) write("\n");
  write(s + "\n");
}

function oneLine(text, max = 120) {
  const t = String(text).replace(/\s+/g, " ");
  return t.length > max ? t.slice(0, max - 3) + "..." : t;
}
function summarizeTool(name, input = {}) {
  const arg = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.description;
  return `${name}: ${oneLine(typeof arg === "string" ? arg : JSON.stringify(input))}`;
}

const ui = {
  onText: (t) => write(t),
  // StructuredOutput is just the agent delivering its final JSON; we print a summary of it instead.
  onToolUse: (t) => t.name !== "StructuredOutput" && line(cyan(`  > ${summarizeTool(t.name, t.input)}`)),
  onToolError: (t) => line(red(`    ! ${oneLine(t, 200)}`)),
};

function deniedText(denials) {
  return denials.map((d) => summarizeTool(d.tool_name, d.tool_input)).join("; ");
}

// Fields the runner writes into a task; cleared when a task is reset.
const RUNNER_FIELDS = ["attempts", "completed_at", "blocked_reason", "result", "base_commit", "commit"];

// --- main ------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));

  const workspace = here(config.workspace);
  fs.mkdirSync(workspace, { recursive: true });

  const store = new TaskStore(args.tasks ?? here(config.tasksFile), here(config.schemas.tasks));
  const runLog = new RunLog(here(config.runsFile));
  const outputSchema = loadSchema(here(config.schemas.agentOutput));
  const verify = args.verify ?? config.verify;

  const sp = config.systemPrompt ?? {};
  const systemText = sp.file ? fs.readFileSync(here(sp.file), "utf8").trim() : undefined;
  const agent = args.agent ?? config.agent ?? "claude";
  if (agent !== "claude" && agent !== "agy") {
    throw new Error(`unknown agent "${agent}" (expected "claude" or "agy")`);
  }

  const snapshotIgnore = config.snapshot?.ignore ?? [];
  const codeOnly = Boolean(config.agentPolicy?.codeOnly);
  const forbiddenTools = config.agentPolicy?.forbiddenTools ?? (codeOnly ? ["run_command", "Bash", "notebook_execution"] : []);
  const failOnForbiddenTool = Boolean(config.agentPolicy?.failOnForbiddenTool);

  const claudeAllow = codeOnly
    ? (config.permissions?.allow ?? []).filter((t) => t !== "Bash" && !t.startsWith("Bash("))
    : config.permissions?.allow;
  const claudeDeny = codeOnly
    ? Array.from(new Set([...(config.permissions?.deny ?? []), "Bash"]))
    : config.permissions?.deny;

  const logDir = args.dryRun ? undefined : here(path.join("logs", new Date().toISOString().replace(/[:.]/g, "-")));
  const session = agent === "agy"
    ? new AgySession({
        cwd: workspace,
        mode: config.agy?.mode ?? config.permissions?.mode,
        dangerouslySkipPermissions: config.agy?.dangerouslySkipPermissions,
        sandbox: config.agy?.sandbox,
        forbiddenTools,
        jsonSchema: outputSchema.schema,
        model: config.model,
        effort: config.effort,
        systemPrompt: sp.mode === "replace" ? systemText : undefined,
        appendSystemPrompt: sp.mode === "append" ? systemText : undefined,
        logDir,
      })
    : new ClaudeSession({
        cwd: workspace,
        permissionMode: config.permissions?.mode,
        allowedTools: claudeAllow,
        disallowedTools: claudeDeny,
        jsonSchema: outputSchema.schema,
        model: config.model,
        effort: config.effort,
        maxBudgetUsd: config.maxBudgetUsd,
        systemPrompt: sp.mode === "replace" ? systemText : undefined,
        appendSystemPrompt: sp.mode === "append" ? systemText : undefined,
        logDir,
      });

  const tasks = store.tasks;
  const doneCount = () => tasks.filter((t) => t.status === "done").length;

  // choose a task: --only <id>, else the first one that is not done
  function pickNext() {
    if (args.only) {
      const t = tasks.find((x) => x.id === args.only);
      if (!t) throw new Error(`--only ${args.only}: no such task id`);
      if (t.status === "done") throw new Error(`task ${t.id} is already done (set its status to "pending" in tasks.json to run it again)`);
      return t;
    }
    return tasks.find((t) => t.status !== "done") ?? null;
  }

  console.log(`agent:     ${agent}${codeOnly ? " (code-only)" : ""}`);
  console.log(`tasks:     ${store.file}  (${doneCount()}/${tasks.length} done)`);
  console.log(`workspace: ${workspace}`);
  console.log(`prompt:    ${sp.file ?? "(none)"} [${sp.mode ?? "-"}]   attempts: ${args.maxAttempts ?? config.maxAttempts}   sensors: ${(config.sensors ?? []).map((s) => s.name).join(", ") || verify || "none"}`);
  console.log(`allow:     ${(claudeAllow ?? []).join(", ") || "-"}`);
  console.log(`deny:      ${(claudeDeny ?? []).join(", ") || "-"}\n`);

  const attemptsFor = (task) => args.maxAttempts ?? task.max_attempts ?? config.maxAttempts;
  const promptCtx = (task) => ({
    taskNumber: tasks.indexOf(task) + 1,
    taskTotal: tasks.length,
    maxAttempts: attemptsFor(task),
    codeOnly,
    doneTasks: tasks.filter((t) => t.status === "done"),
  });

  if (args.dryRun) {
    const task = pickNext();
    if (!task) return console.log("all tasks are done");
    console.log(`next task: ${task.id} [${task.status}] ${task.title}\n`);
    console.log("----- system prompt (" + (sp.mode ?? "-") + ") -----\n" + (systemText ?? "(none)"));
    console.log("\n----- task prompt (user message) -----\n" + config.buildPrompt(task, promptCtx(task)));
    console.log(`\n----- required reply (enforced) -----\nJSON with: ${Object.keys(outputSchema.schema.properties).join(", ")}   [${config.schemas.agentOutput}]`);
    return;
  }

  const cp = new Checkpoints(workspace);
  cp.ensure();

  if (args.reset || args.resetAll) {
    await doReset();
    return;
  }

  let interrupted = false;
  process.on("SIGINT", () => {
    interrupted = true;
    session.interrupt();
  });

  let totalCost = 0;
  const totalUsage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, thinking_tokens: 0 };

  function formatUsage(u) {
    if (!u) return "";
    const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
    return `, in:${k(u.input_tokens ?? 0)} out:${k(u.output_tokens ?? 0)}${u.cache_read_tokens ? ` cache:${k(u.cache_read_tokens)}` : ""}`;
  }

  // Runs one task through up to N attempts. Returns "done" | "blocked" | "interrupted".
  async function runTask(task) {
    const maxAttempts = attemptsFor(task);
    session.reset(); // fresh session per task; retries below continue the SAME session
    session.setOverrides?.({ model: task.model ?? undefined, effort: task.effort ?? undefined });
    if (!task.base_commit) {
      // checkpoint = what src/ looked like before this task. Edits you made by hand get their own commit.
      if (cp.isDirty()) cp.commitAll(`changes made outside the harness (before ${task.id})`);
      task.base_commit = cp.head();
      store.save();
    }
    let prompt = config.buildPrompt(task, promptCtx(task));

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      line(`${green("==>")} ${task.id} ${task.title}  ${dim(`(attempt ${attempt}/${maxAttempts})`)}`);

      const startedAt = new Date();
      const before = snapshot(workspace, { ignorePatterns: snapshotIgnore });
      let result = null;
      let crash = null;
      try {
        result = await session.run(prompt, ui);
      } catch (err) {
        crash = err.message;
      }
      const observed = diffSnapshots(before, snapshot(workspace, { ignorePatterns: snapshotIgnore }));
      if (result) {
        totalCost += result.costUsd;
        if (result.usage) {
          totalUsage.input_tokens += result.usage.input_tokens ?? 0;
          totalUsage.output_tokens += result.usage.output_tokens ?? 0;
          totalUsage.cache_read_tokens += result.usage.cache_read_tokens ?? 0;
          totalUsage.thinking_tokens += result.usage.thinking_tokens ?? 0;
        }
      }

      // ---- classify the attempt ----
      let outcome; // done | error | invalid_output | verify_failed | needs_human | interrupted | crashed
      let feedback = ""; // what we tell the agent if it gets another try
      let out = null;
      let verifyInfo = null;
      let sensorBlockedReason = null;

      if (crash) {
        outcome = "crashed";
        feedback = `The previous run crashed: ${crash}`;
      } else if (result.subtype === "interrupted" || interrupted) {
        outcome = "interrupted";
      } else if (result.isError) {
        outcome = "error";
        feedback = `The previous run ended with an error (${result.subtype}).`;
      } else {
        out = result.structuredOutput;
        const schemaErr = out ? outputSchema.validate(out) : "no structured output returned";
        if (schemaErr) {
          outcome = "invalid_output";
          feedback = `Your reply did not match the required JSON schema: ${schemaErr}`;
          out = null;
        } else if (out.needs_human) {
          outcome = "needs_human";
        } else if (out.status === "error") {
          outcome = "error";
          feedback = `You reported status "error": ${out.error ?? "(no details)"}`;
          if (result.denials.length) feedback += `\nDenied tool calls: ${deniedText(result.denials)}`;
        } else if (failOnForbiddenTool && result.denials.length > 0) {
          outcome = "verify_failed";
          feedback = `Code-only policy violation: you executed forbidden command tool(s): ${deniedText(result.denials)}. Do NOT run commands; only edit/create files and let the harness sensors verify.`;
        } else {
          outcome = "done";
          const sensorsConfig = config.sensors ?? [];
          if (sensorsConfig.length > 0 || verify || task.verify) {
            line(dim("  sensors: running independent verification..."));
            const report = runSensors({
              workspace,
              sensorsConfig,
              task,
              observed,
              cliVerify: verify,
            });
            for (const s of report.results) {
              const badge = s.ok ? green("ok") : red("FAIL");
              line(dim(`    - ${s.name}: `) + badge + (s.duration_ms ? dim(` (${(s.duration_ms / 1000).toFixed(1)}s)`) : ""));
            }
            verifyInfo = { ok: report.ok, action: report.action, sensors: report.results };
            if (!report.ok) {
              if (report.action === "block") {
                outcome = "needs_human";
                sensorBlockedReason = report.feedback;
              } else {
                outcome = "verify_failed";
                feedback = report.feedback;
              }
            }
          }
        }
      }

      // ---- show it ----
      if (!atLineStart) write("\n");
      if (out) {
        line(`  ${out.status === "done" ? green("agent: done") : red("agent: error")} - ${oneLine(out.summary, 200)}`);
        if (out.files_created?.length) line(dim(`    created:  ${out.files_created.join(", ")}`));
        if (out.files_modified?.length) line(dim(`    modified: ${out.files_modified.join(", ")}`));
        if (out.commands_run?.length) line(dim(`    commands: ${out.commands_run.map((c) => `${oneLine(c.command, 50)} (${c.ok ? "ok" : "failed"})`).join("; ")}`));
        if (out.error) line(red(`    error: ${oneLine(out.error, 200)}`));
        if (out.needs_human) line(yellow(`    needs human: ${oneLine(out.human_reason ?? "", 200)}`));
      }
      if (result?.denials?.length) line(yellow(`  forbidden/denied tool calls (recorded): ${oneLine(deniedText(result.denials), 200)}`));
      line(dim(`  observed: +${observed.created.length} created, ~${observed.modified.length} modified, -${observed.deleted.length} deleted`));
      const color = outcome === "done" ? green : outcome === "interrupted" ? yellow : red;
      const costStr = result ? (result.costUsd > 0 ? `, ~$${result.costUsd.toFixed(4)}` : "") + formatUsage(result.usage) : "";
      line(color(`  outcome: ${outcome}`) + dim(`  (${((Date.now() - startedAt) / 1000).toFixed(0)}s${costStr})`));
      if (feedback && outcome !== "done") line(dim(`  ${oneLine(feedback, 240)}`));

      // ---- record it ----
      task.attempts = (task.attempts ?? 0) + 1;
      runLog.append({
        task_id: task.id,
        attempt,
        started_at: startedAt.toISOString(),
        duration_s: Math.round((Date.now() - startedAt) / 1000),
        session_id: session.sessionId,
        cost_usd: result?.costUsd ?? 0,
        usage: result?.usage ?? null,
        outcome,
        agent_output: out,
        ...(out ? {} : { raw_text: result?.text || crash || null }),
        observed_changes: observed,
        denials: result?.denials ?? [],
        verify: verifyInfo,
        prompt,
      });

      if (outcome === "done") {
        task.status = "done";
        task.completed_at = new Date().toISOString();
        task.blocked_reason = null;
        task.result = out;
        task.commit = cp.commitAll(`${task.id} done: ${task.title}`);
        store.save();
        return "done";
      }
      if (outcome === "interrupted") {
        store.save(); // keeps the attempts count; status stays as it was
        return "interrupted";
      }
      if (outcome === "needs_human") {
        const reason = sensorBlockedReason
          ? `sensor blocked: ${sensorBlockedReason}`
          : `agent needs a human: ${out.human_reason ?? out.error ?? "(no reason given)"}`;
        block(task, reason, out);
        return "blocked";
      }

      // retryable: error | invalid_output | verify_failed | crashed
      store.save();
      if (attempt === maxAttempts) {
        block(task, `still failing after ${maxAttempts} attempts. Last problem: ${oneLine(feedback, 300)}`, out);
        return "blocked";
      }
      prompt = config.buildRetryPrompt(task, { attempt: attempt + 1, maxAttempts, feedback });
    }
  }

  function block(task, reason, out) {
    task.status = "blocked";
    task.blocked_reason = reason;
    task.result = out ?? task.result ?? null;
    store.save();
  }

  // ---- reset: put src/ and the task list back to an earlier point ----
  async function doReset() {
    let target;
    let affected;
    let label;
    if (args.resetAll) {
      target = cp.baseline();
      if (!target) throw new Error("no baseline checkpoint found");
      affected = tasks;
      label = "baseline, before the first task";
    } else {
      const idx = tasks.findIndex((t) => t.id === args.reset);
      if (idx < 0) throw new Error(`--reset ${args.reset}: no such task id`);
      const t = tasks[idx];
      if (!t.base_commit) {
        throw new Error(`task ${t.id} has no checkpoint (it never started, or it ran before checkpoints existed), so there is nothing to go back to`);
      }
      target = t.base_commit;
      affected = tasks.slice(idx);
      label = `state before ${t.id}`;
    }
    if (!cp.exists(target)) throw new Error(`checkpoint ${target} no longer exists in ${workspace}/.git`);

    console.log("reset plan");
    console.log(`  src/ goes back to:  ${cp.describe(target)}   (${label})`);
    console.log(`  back to pending:    ${affected.map((t) => t.id).join(", ")}`);
    if (cp.isDirty()) console.log(yellow("  src/ has uncommitted changes: they are committed to the backup branch first"));
    console.log(dim("  nothing is lost for good: the current state is kept on a backup/<time> git branch") + "\n");

    if (!args.yes) {
      if (!process.stdin.isTTY) throw new Error("not an interactive terminal: add --yes to confirm the reset");
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question("proceed? [y/N] ")).trim().toLowerCase();
      rl.close();
      if (answer !== "y" && answer !== "yes") return console.log("cancelled, nothing changed");
    }

    const { backupBranch } = cp.resetTo(target);
    for (const t of affected) {
      t.status = "pending";
      for (const k of RUNNER_FIELDS) delete t[k];
    }
    store.save();
    runLog.append({
      event: "reset",
      at: new Date().toISOString(),
      target: args.resetAll ? "baseline" : args.reset,
      target_commit: target,
      backup_branch: backupBranch,
      tasks_reset: affected.map((t) => t.id),
    });
    line(green(`reset done. ${affected.length} task(s) are pending again.`));
    if (backupBranch) line(dim(`  previous state saved on branch ${backupBranch}  (to get it back: git -C src reset --hard ${backupBranch})`));
    line(dim("  run  npm start  to redo them."));
  }

  // ---- the loop (Step 3) ----
  let stopped = null; // the task that needs a human
  while (!interrupted) {
    const task = pickNext();
    if (!task) break;
    if (task.status === "blocked" && !args.only) {
      stopped = task; // blocked from an earlier run: don't skip past it
      break;
    }
    const outcome = await runTask(task);
    if (outcome === "blocked") {
      stopped = task;
      break;
    }
    if (outcome === "interrupted" || args.only) break;
    line();
  }

  line();
  if (interrupted) line(yellow("interrupted. The current task stays as it was; run again to continue."));
  if (stopped) {
    line(red(`STOPPED: ${stopped.id} "${stopped.title}" needs a human.`));
    line(`  reason: ${stopped.blocked_reason}`);
    line(dim(`  details: ${config.runsFile} (task_id ${stopped.id}). To continue: fix the cause, optionally add "human_notes" to the task,`));
    line(dim(`  then run  npm start -- --only ${stopped.id}   (or set its status to "pending" in tasks.json).`));
    process.exitCode = 2;
  } else if (!interrupted) {
    line(green(`all tasks done (${doneCount()}/${tasks.length}).`));
  } else {
    process.exitCode = 1;
  }
  line(dim(`~$${totalCost.toFixed(4)} api-equivalent this run.${formatUsage(totalUsage)}`));
}

main().catch((err) => {
  console.error(red(`error: ${err.message}`));
  process.exit(1);
});
