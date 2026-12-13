# Portable Coding Agent Harness (`.harness`)

A self-contained, project-agnostic task runner for autonomous coding agents (**Claude Code** `claude` and **Antigravity CLI** `agy`). Copy this `.harness/` folder into any repository, initialize it for that project, generate `tasks.json`, and run tasks unattended with git checkpoints and structured JSON output enforcement.

## Structure

- `run.js` — Main task loop (`tasks.json` → agent turn → schema validation → optional `verify` → git checkpoint).
- `config.js` — Project-specific knobs (`agent`, `workspace`, `permissions`, `agy`, `verify`, `maxAttempts`, prompt builders).
- `system.md` — Generic, reusable system instructions shared across projects.
- `claude-cli.js` / `agy-cli.js` — Headless CLI drivers (`claude -p` / `agy --print`).
- `tasks.json` — Ordered task queue validated against `schemas/tasks.schema.json`.
- `task_runs.json` — Attempt history and diagnostics (auto-created on first run).
- `checkpoint.js` / `snapshot.js` / `store.js` — Git checkpoints, file-change tracking, schema validation.
- `schemas/` — JSON Schemas for `tasks.json` and the agent's final structured reply.
- `skills/` — Portable skills for *another AI* to initialize, write tasks, and troubleshoot this harness consistently across projects.

## Skills (for your Assistant AI)

When setting up or operating `.harness` in any project, point your AI assistant (Antigravity, Claude Code, Codex, Cursor, etc.) to the relevant skill:

1. **Initialize for a new project**: `.harness/skills/harness-init/SKILL.md`
   - Surveys the repo, asks clarifying questions (scope, agent backend, Docker/local runtime, git strategy, `AGENTS.md`/`CLAUDE.md` integration), creates `docs/architecture.md` if missing, and configures `config.js`.
2. **Generate or update `tasks.json`**: `.harness/skills/harness-write-tasks/SKILL.md`
   - Turns requirements or design docs into schema-valid, dependency-ordered tasks with verifiable acceptance criteria.
3. **Debug blocked tasks or reset state**: `.harness/skills/harness-troubleshoot/SKILL.md`
   - Inspects `task_runs.json` and `logs/`, unblocks tasks with `human_notes`, or safely rolls back checkpoints.

## Quick Usage

Install dependencies once (`npm --prefix .harness install`), then run from `.harness/` (with `npm run ...`) or from project root (with `npm --prefix .harness run ...`):

```bash
# Check JS syntax of all harness files
npm --prefix .harness run check

# Preview next task & prompts without calling any agent
npm --prefix .harness run dry-run
npm --prefix .harness run agy:dry-run
npm --prefix .harness run claude:dry-run

# Run all pending tasks (default config.agent, or force agy / claude)
npm --prefix .harness start
npm --prefix .harness run agy
npm --prefix .harness run claude

# Run a single task (or retry a blocked task)
npm --prefix .harness run only -- T001
npm --prefix .harness run agy -- --only T001

# Override verification command or retry budget
npm --prefix .harness start -- --verify "npm test" --max-attempts 5

# Roll back workspace to before a task (creates a backup/<timestamp> git branch first)
npm --prefix .harness run reset -- T002
npm --prefix .harness run reset:all
```
