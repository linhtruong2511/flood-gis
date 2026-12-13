// The knobs you design. Paths are relative to this harness/ folder.

module.exports = {
  agent: "claude", // "claude" | "agy" (override with --agent <name>)
  workspace: "..", // the agent's cwd; generated code lands here

  // Data files
  tasksFile: "tasks.json", // task list + status (the runner marks tasks done/blocked here)
  runsFile: "task_runs.json", // history of every attempt (created on first run)
  schemas: {
    tasks: "schemas/tasks.schema.json",
    agentOutput: "schemas/agent-output.schema.json", // the JSON the agent must reply with
  },

  // System prompt, written in the file below.
  //   "append"  -> added on top of Claude Code's built-in prompt (keeps its tool guidance). Recommended.
  //   "replace" -> your prompt ONLY. Full control, but you must explain tool usage yourself.
  systemPrompt: { file: "system.md", mode: "append" },

  // Tool permissions. Runs are unattended: anything not allowed here is DENIED (nobody to ask).
  // Rule syntax: "Tool" or "Tool(pattern)". These are guardrails, not a sandbox:
  // "Bash(node *)" can still run arbitrary JS.
  permissions: {
    mode: "acceptEdits", // auto-approve file edits inside the workspace
    allow: [
      "Read", "Glob", "Grep", "Edit", "Write",
      "Bash(node *)",
      "Bash(npm install*)", "Bash(npm test*)", "Bash(npm run *)",
      "Bash(docker compose *)",
    ],
    deny: [
      "Bash(rm *)", "Bash(git push*)", "WebFetch", "WebSearch",
      // the harness owns the git history of src/ (checkpoints); the agent must not rewrite it
      "Bash(git commit*)", "Bash(git reset*)", "Bash(git checkout*)", "Bash(git clean*)", "Bash(git branch*)", "Bash(git tag*)",
    ],
  },

  model: undefined, // "sonnet" | "opus" | full model name; undefined = agent's default
  effort: undefined, // low | medium | high | xhigh | max
  maxBudgetUsd: 2, // spend cap PER ATTEMPT (Claude only)

  // Antigravity CLI (agy) options used when agent === "agy"
  agy: {
    mode: "accept-edits", // "accept-edits" | "auto" | "plan"
    dangerouslySkipPermissions: false,
    sandbox: false,
  },
  // Denied tool calls never fail an attempt by themselves: they are recorded in task_runs.json
  // and shown as a warning. If the agent can't finish without the denied tool it reports
  // needs_human (see system.md) and the runner stops.

  // Step 3: how many times the agent may try one task (first try + fixes) before we stop
  // and hand it to a human. Per-task override: "max_attempts" in tasks.json.
  maxAttempts: 3,

  // Optional independent check run in the workspace after the agent says "done".
  // Non-zero exit = the attempt failed and the output is fed back to the agent.
  // e.g. "node --test" or "npm test". null = trust the agent.
  verify: null,

  // ---- Step 1: how a task becomes the prompt -------------------------------------------------
  // (The system prompt from system.md is sent separately, as the system prompt.)
  buildPrompt(task, { taskNumber, taskTotal, maxAttempts }) {
    const lines = [
      `# Task ${task.id} (${taskNumber}/${taskTotal}): ${task.title}`,
      "",
      task.description,
      "",
      "## Acceptance criteria",
      ...task.acceptance_criteria.map((c) => `- ${c}`),
    ];
    if (task.human_notes) lines.push("", "## Notes from the human", task.human_notes);
    lines.push("", `You have up to ${maxAttempts} attempts. When done, reply with the result JSON.`);
    return lines.join("\n");
  },

  // Prompt for attempts 2..N. `feedback` says what went wrong with the previous attempt.
  buildRetryPrompt(task, { attempt, maxAttempts, feedback }) {
    return [
      `Attempt ${attempt}/${maxAttempts} for task ${task.id}: ${task.title}`,
      "",
      "The previous attempt did not pass:",
      feedback,
      "",
      "Fix the problem (inspect the current files first), then reply with the result JSON.",
      attempt === maxAttempts
        ? "This is the last attempt. If you still cannot finish, set status to error and needs_human to true, and explain why."
        : "",
    ].join("\n");
  },
};
