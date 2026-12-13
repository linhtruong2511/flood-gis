// Project-specific configuration for the portable .harness runner.
// Moving to another repository only requires adapting this file and tasks.json.

const offLimitsPatterns = [
  "data/**",
  ".env",
  "backend/.env",
  "frontend/.env",
  "backend/app/*/migrations/**",
  "docs/db.sql",
];

module.exports = {
  agent: "agy", // "claude" | "agy" (override with --agent <name>)
  workspace: "..", // project root

  // Data files
  tasksFile: "tasks.json",
  runsFile: "task_runs.json",
  schemas: {
    tasks: "schemas/tasks.schema.json",
    agentOutput: "schemas/agent-output.schema.json",
  },

  systemPrompt: { file: "system.md", mode: "append" },

  // Code-only policy: agent focuses strictly on reading/editing code; sensors run builds/tests.
  agentPolicy: {
    codeOnly: true,
    forbiddenTools: ["run_command", "Bash", "notebook_execution"],
    failOnForbiddenTool: false, // true = reject attempts that call shell tools
  },

  // Ignore build artifacts & runtime logs when computing workspace diffs.
  snapshot: {
    ignore: [
      "**/node_modules/**",
      "**/.git/**",
      "**/__pycache__/**",
      "**/dist/**",
      ".harness/logs/**",
    ],
  },

  // Claude Code tool permissions (enforced natively by claude-cli; filtered automatically when codeOnly=true).
  permissions: {
    mode: "acceptEdits",
    allow: ["Read", "Glob", "Grep", "Edit", "Write"],
    deny: [
      "Bash", "WebFetch", "WebSearch",
    ],
  },

  model: undefined,
  effort: undefined,
  maxBudgetUsd: 2,

  agy: {
    mode: "accept-edits",
    dangerouslySkipPermissions: false,
    sandbox: false,
  },

  maxAttempts: 3,

  // Legacy single-command override (null = rely on sensors below).
  verify: null,

  // Automated independent verification sensors (executed by the runner after agent finishes).
  sensors: [
    {
      name: "off-limits",
      type: "off_limits",
      patterns: offLimitsPatterns,
      onFail: "retry",
    },
    {
      name: "diff-sanity",
      type: "diff_sanity",
      when: "always",
      onFail: "retry",
    },
    {
      name: "docker-api-up",
      type: "command",
      command: "docker compose -f backend/docker-compose.yml exec -T api true",
      when: { paths: ["backend/**"] },
      onFail: "block",
      timeoutMs: 15_000,
    },
    {
      name: "backend-check",
      type: "command",
      command: "docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check",
      when: { paths: ["backend/**"] },
      onFail: "retry",
      timeoutMs: 60_000,
    },
    {
      name: "backend-test",
      type: "command",
      command: "docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood",
      when: { paths: ["backend/**"] },
      onFail: "retry",
      timeoutMs: 180_000,
    },
    {
      name: "frontend-build",
      type: "command",
      command: "npm --prefix frontend run build",
      when: { paths: ["frontend/**"] },
      onFail: "retry",
      timeoutMs: 120_000,
    },
  ],

  buildPrompt(task, { taskNumber, taskTotal, maxAttempts, codeOnly, doneTasks = [] }) {
    const lines = [
      `# Task ${task.id} (${taskNumber}/${taskTotal}): ${task.title}`,
      "",
      task.description,
      "",
      "## Acceptance criteria",
      ...task.acceptance_criteria.map((c) => `- ${c}`),
    ];

    if (task.context_files?.length) {
      lines.push("", "## Context files (inspect these first)", ...task.context_files.map((f) => `- ${f}`));
    }

    const recentDone = doneTasks.slice(-3);
    if (recentDone.length) {
      lines.push(
        "",
        "## Recent completed tasks (already in workspace)",
        ...recentDone.map((t) => `- ${t.id}: ${t.result?.summary ?? t.title}`),
      );
    }

    lines.push(
      "",
      "## Project constraints",
      "- Read `AGENTS.md` and `docs/architecture.md` only if you need repo conventions; do NOT re-read `.harness/tasks.json` or `docs/tasks.md`.",
      `- Off-limits (do not modify): ${offLimitsPatterns.map((p) => `\`${p}\``).join(", ")}.`,
    );

    if (codeOnly) {
      lines.push(
        "- CODE-ONLY MODE: Do NOT run any shell/terminal commands, builds, tests, or checks (`run_command`, `Bash`, etc.). Only read, create, and edit source files. External harness sensors will run verification automatically after you finish.",
      );
    }

    if (task.human_notes) lines.push("", "## Notes from the human", task.human_notes);
    lines.push("", `You have up to ${maxAttempts} attempts. When done, reply with the result JSON.`);
    return lines.join("\n");
  },

  buildRetryPrompt(task, { attempt, maxAttempts, feedback }) {
    return [
      `Attempt ${attempt}/${maxAttempts} for task ${task.id}: ${task.title}`,
      "",
      "The previous attempt failed automated sensor verification:",
      feedback,
      "",
      "Inspect only the relevant files, fix the code without running shell commands, and reply with the result JSON.",
      attempt === maxAttempts
        ? "This is the last attempt. If you still cannot finish, set status to error and needs_human to true, and explain why."
        : "",
    ].join("\n");
  },
};
