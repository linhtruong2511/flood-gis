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
const { spawnSync } = require("child_process");
const config = require("./config");
const { TaskStore, RunLog, loadSchema } = require("./store");
const { snapshot, diffSnapshots } = require("./snapshot");
const { Checkpoints } = require("./checkpoint");
const { ClaudeSession } = require("./claude-cli");
const { AgySession } = require("./agy-cli");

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

  const logDir = args.dryRun ? undefined : here(path.join("logs", new Date().toISOString().replace(/[:.]/g, "-")));
  const session = agent === "agy"
    ? new AgySession({
        cwd: workspace,
        mode: config.agy?.mode ?? config.permissions?.mode,
        dangerouslySkipPermissions: config.agy?.dangerouslySkipPermissions,
        sandbox: config.agy?.sandbox,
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
        allowedTools: config.permissions?.allow,
        disallowedTools: config.permissions?.deny,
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

  console.log(`agent:     ${agent}`);
  console.log(`tasks:     ${store.file}  (${doneCount()}/${tasks.length} done)`);
  console.log(`workspace: ${workspace}`);
  console.log(`prompt:    ${sp.file ?? "(none)"} [${sp.mode ?? "-"}]   attempts: ${args.maxAttempts ?? config.maxAttempts}   verify: ${verify ?? "none"}`);
  console.log(`allow:     ${(config.permissions?.allow ?? []).join(", ")}`);
  console.log(`deny:      ${(config.permissions?.deny ?? []).join(", ") || "-"}\n`);

  const attemptsFor = (task) => args.maxAttempts ?? task.max_attempts ?? config.maxAttempts;
  const promptCtx = (task) => ({
    taskNumber: tasks.indexOf(task) + 1,
    taskTotal: tasks.length,
    maxAttempts: attemptsFor(task),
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

  // Runs one task through up to N attempts. Returns "done" | "blocked" | "interrupted".
  async function runTask(task) {
    const maxAttempts = attemptsFor(task);
    session.reset(); // fresh session per task; retries below continue the SAME session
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
      const before = snapshot(workspace);
      let result = null;
      let crash = null;
      try {
        result = await session.run(prompt, ui);
      } catch (err) {
        crash = err.message;
      }
      const observed = diffSnapshots(before, snapshot(workspace));
      if (result) totalCost += result.costUsd;

      // ---- classify the attempt ----
      let outcome; // done | error | invalid_output | verify_failed | needs_human | interrupted | crashed
      let feedback = ""; // what we tell the agent if it gets another try
      let out = null;
      let verifyInfo = null;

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
          if (result.denials.length) feedback += `
Denied tool calls: ${deniedText(result.denials)}`;
        } else {
          outcome = "done";
          if (verify) {
            line(dim(`  verify: ${verify}`));
            const v = spawnSync(verify, { cwd: workspace, shell: true, encoding: "utf8", timeout: 300_000 });
            const tail = `${v.stdout ?? ""}${v.stderr ?? ""}`.trim().slice(-1500);
            verifyInfo = { command: verify, exit_code: v.status, output_tail: tail };
            if (v.status !== 0) {
              outcome = "verify_failed";
              feedback = `The verification command \`${verify}\` failed (exit ${v.status}). Output (tail):\n${tail}`;
            }
          }
        }
      }

      // ---- show it ----
      if (!atLineStart) write("\n");
      if (out) {
        line(`  ${out.status === "done" ? green("agent: done") : red("agent: error")} - ${oneLine(out.summary, 200)}`);
        if (out.files_created.length) line(dim(`    created:  ${out.files_created.join(", ")}`));
        if (out.files_modified.length) line(dim(`    modified: ${out.files_modified.join(", ")}`));
        if (out.commands_run.length) line(dim(`    commands: ${out.commands_run.map((c) => `${oneLine(c.command, 50)} (${c.ok ? "ok" : "failed"})`).join("; ")}`));
        if (out.error) line(red(`    error: ${oneLine(out.error, 200)}`));
        if (out.needs_human) line(yellow(`    needs human: ${oneLine(out.human_reason ?? "", 200)}`));
      }
      if (result?.denials?.length) line(yellow(`  denied tool calls (recorded): ${oneLine(deniedText(result.denials), 200)}`));
      line(dim(`  observed: +${observed.created.length} created, ~${observed.modified.length} modified, -${observed.deleted.length} deleted`));
      const color = outcome === "done" ? green : outcome === "interrupted" ? yellow : red;
      line(color(`  outcome: ${outcome}`) + dim(`  (${((Date.now() - startedAt) / 1000).toFixed(0)}s${result ? `, ~$${result.costUsd.toFixed(4)}` : ""})`));
      if (feedback && outcome !== "done") line(dim(`  ${oneLine(feedback, 200)}`));

      // ---- record it ----
      task.attempts = (task.attempts ?? 0) + 1;
      runLog.append({
        task_id: task.id,
        attempt,
        started_at: startedAt.toISOString(),
        duration_s: Math.round((Date.now() - startedAt) / 1000),
        session_id: session.sessionId,
        cost_usd: result?.costUsd ?? 0,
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
        block(task, `agent needs a human: ${out.human_reason ?? out.error ?? "(no reason given)"}`, out);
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
  line(dim(`~$${totalCost.toFixed(4)} api-equivalent this run.`));
}

main().catch((err) => {
  console.error(red(`error: ${err.message}`));
  process.exit(1);
});
