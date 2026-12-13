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

## Step 2: Ask Clarifying Questions

Summarize what you found in 3–5 bullet points, then ask the user these essential questions (skip any already answered unambiguously in `AGENTS.md`/`CLAUDE.md`, or confirm them):

1. **Project Scope & Workspace (`config.workspace`)**:
   - Should the coding agent work inside an isolated `src/` folder (`"../src"`) or across the project root (`".."`, e.g., `backend/` + `frontend/`)?
   - Which directories/files are **off-limits** (e.g., `data/`, `infra/`, migrations, `.env`)?
2. **Agent Backend & Permissions**:
   - Default agent: `agy` (Antigravity CLI) or `claude` (Claude Code)? Any preferred `model` / `effort`?
   - Permission mode: for `agy`, `accept-edits` (recommended) vs `auto` vs `plan`; for `claude`, which `Bash(...)` / tool patterns should be allowed or denied?
3. **Execution & Verification Environment**:
   - Do tests/builds run locally or inside Docker (e.g., `docker compose exec -T <service> ...`)?
   - What command should `config.verify` run after each task (or `null` to let the agent run checks per task)?
   - Are there forbidden commands (e.g., DB migrations, `rm`, `git push`, package installs without approval)?
4. **Git Checkpoint Strategy**:
   - Note: `checkpoint.js` runs `git add -A && git commit` in `config.workspace`, and `--reset` runs `git reset --hard` (after saving a `backup/<timestamp>` branch).
   - If `workspace` is `".."` (the main git repo), ask whether the user wants a dedicated branch (e.g. `git checkout -b harness-run`) and whether `.harness/` should stay untracked/`.gitignore`d.
5. **Agent Rule Integration & Skill Discovery**:
   - Should we add a short note in `AGENTS.md` and/or `CLAUDE.md` reminding interactive/harness agents about `.harness/` (or `docs/architecture.md`)?
   - Does the user also want `.harness/skills/` registered in `.agents/skills.json` (or linked into `.agents/skills/`) for automatic discovery by Antigravity?
6. **Architecture Documentation**:
   - Confirm creating `<project_root>/docs/architecture.md` (if missing) or updating it so every coding agent shares a consistent mental model of the system.

Do **not** modify `.harness/config.js`, `AGENTS.md`, `CLAUDE.md`, or `docs/architecture.md` until the user confirms their choices.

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

1. Check that `ajv` is resolvable by Node.js and CLI binaries (`agy` / `claude`) exist on `PATH`.
2. Verify syntax of `.harness/config.js` (`node -c .harness/config.js`).
3. Run `node .harness/run.js --dry-run` (if `tasks.json` exists) to confirm workspace path, prompt assembly, and schema loading.
4. Report exact files created/updated and remind the user of git status / suggested commit message if the repo has uncommitted changes.
