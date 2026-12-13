---
name: harness-init
description: Initialize the portable .harness folder for a repository. Surveys the codebase, asks the user clarifying questions (scope, agent backend, runtime/Docker rules, git checkpoints, AGENTS.md/CLAUDE.md references), creates docs/architecture.md if missing, and configures .harness/config.js.
---

# Initialize `.harness` for a Project

Use this skill when setting up `.harness/` in a new or existing project so that autonomous coding runs stay consistent, safe, and aligned with the repository's architecture and rules.

## Step 1: Survey the Repository (Read-Only)

Before asking questions or editing any file, inspect the project root:
1. Directory layout (`src/`, `backend/`, `frontend/`, `app/`, `packages/`, `tests/`, `docs/`).
2. Existing rule/guide files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/architecture.md`).
3. Tooling & runtime files (`package.json`, `pyproject.toml`, `requirements.txt`, `Dockerfile`, `docker-compose.yml`, `Makefile`, `.gitignore`).
4. Git status & branches (`git status -s`, `git branch --show-current`).

## Step 2: Ask Clarifying Questions (One at a Time)

Summarize what you found in 3–5 bullet points first, then clarify remaining decisions **one question at a time** (skip any already answered unambiguously in `AGENTS.md`/`CLAUDE.md`, or confirm them briefly):

- **Always ask 1 question per turn** — do NOT dump a multi-question list all at once.
- **Offer concrete choices with a `(Recommended)` option** (prefer the interactive `ask_question` tool if available, otherwise a short numbered list marking the recommended choice).
- Cover these topics sequentially as needed:
  1. **Project Scope & Workspace (`config.workspace` & off-limits)**:
     - Isolated `src/` (`"../src"`) vs full project root (`".."`, e.g., `backend/` + `frontend/`), plus any off-limits paths (`data/`, `.env`, `migrations/`, etc.).
  2. **Agent Backend & Permissions**:
     - `agy` (Antigravity CLI, e.g. `accept-edits` vs `auto` vs `plan`) vs `claude` (Claude Code), plus optional `model` / `effort`.
  3. **Execution, Dependencies & Verification (`config.verify`)**:
     - Local vs Docker runtime (`docker compose ... exec -T <service> ...`), forbidden commands, `config.verify` command (or `null`), and installing missing harness deps (e.g., `ajv`).
  4. **Git Checkpoint Strategy**:
     - Note: `checkpoint.js` runs `git add -A && git commit` in `config.workspace`, and `--reset` runs `git reset --hard` (after saving a `backup/<timestamp>` branch).
     - Dedicated branch (e.g., `harness-run`) vs current branch, `.gitignore` rules for harness runtime files (`logs/`, `node_modules/`), and whether to clear old `task_runs.json`.
  5. **Architecture Docs, Rules & Skill Discovery**:
     - Creating/populating `<project_root>/docs/architecture.md`, adding a short reference in `AGENTS.md`/`CLAUDE.md`, and registering `.harness/skills/` in `.agents/skills/` (or `.agents/skills.json`).

Do **not** modify `.harness/config.js`, `AGENTS.md`, `CLAUDE.md`, or `docs/architecture.md` until all relevant choices are confirmed.

## Step 3: Apply Configuration & Docs

Once the user answers:

1. **Create `docs/architecture.md` (if missing)** at `<project_root>/docs/architecture.md`:
   - Auto-create `<project_root>/docs/` if it does not exist.
   - Keep `architecture.md` concise and factual (derived strictly from files you actually read):
     - Tech stack & services
     - Directory map (where backend, frontend, tests, configs live)
     - Key entry points, data flow, and API/schema conventions
     - How to run checks, tests, and builds (local vs Docker)
     - Hard constraints / off-limits paths
   - If `docs/architecture.md` already exists, leave it intact unless the user explicitly asks to update it.

2. **Configure `.harness/config.js`**:
   - Set `agent` (`"claude"` or `"agy"`).
   - Set `workspace` (`"../src"` or `".."`).
   - Update `permissions.allow` / `permissions.deny` (for Claude) and `agy` options (`mode`, `dangerouslySkipPermissions`, `sandbox`) to match the confirmed runtime rules.
   - Set `verify`, `model`, `effort`, `maxAttempts` as requested.
   - Keep `.harness/system.md` **project-agnostic** — do not hardcode project-specific paths or tech stacks into `system.md` unless strictly necessary.

3. **Optional `AGENTS.md` / `CLAUDE.md` / `.agents/skills.json` updates** (only if user opted in):
   - Add a concise section pointing to `docs/architecture.md` and `.harness/skills/` (init, write-tasks, troubleshoot).

## Step 4: Verify Setup

1. Check that dependencies in `.harness/package.json` (such as `ajv`) are installed (`npm --prefix .harness install` if missing) and CLI binaries (`agy` / `claude`) exist on `PATH`.
2. Verify syntax of `.harness/` scripts (`npm --prefix .harness run check`).
3. Run `npm --prefix .harness run dry-run` (or `agy:dry-run` / `claude:dry-run`) if `tasks.json` exists to confirm workspace path, prompt assembly, and schema loading.
4. Report exact files created/updated and remind the user of git status / suggested commit message if the repo has uncommitted changes.
