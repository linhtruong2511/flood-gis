---
name: harness-write-tasks
description: Convert a feature plan, PRD, or docs/tasks.md into a schema-valid .harness/tasks.json with small, ordered, verifiable tasks.
---

# Write `.harness/tasks.json`

Use this skill when creating or updating `.harness/tasks.json` for a project.

## Step 1: Read Context & Schema

Read:
1. `.harness/schemas/tasks.schema.json` (exact allowed fields and constraints).
2. `.harness/config.js` (to see `workspace`, `verify`, `maxAttempts`, and `buildPrompt`).
3. Project context: `docs/architecture.md`, `AGENTS.md` / `CLAUDE.md`, and any user-provided plan (e.g., `docs/tasks.md`).

## Step 2: Design the Task Breakdown

Follow these rules to maximize unattended success rate:
- **Small & atomic**: Each task should touch a cohesive set of files and be completable within 1–3 attempts. Split large features into Backend/Schema → API/Service → Frontend/UI → QA/Integration tasks.
- **Explicit file paths & symbols**: Name the target files, functions, classes, and endpoints in `description` so the agent spends fewer turns searching.
- **Verifiable `acceptance_criteria`**: Every criterion must be objectively checkable (e.g. exact endpoint response shape, unit test passing, `tsc --noEmit` exit 0, UI interaction behavior). Avoid vague criteria like "clean code" or "works well".
- **Respect project rules**: If `AGENTS.md` forbids certain commands (e.g. local `python`/`npm`, running `migrate`, modifying DB schema), note that in `human_notes` on the relevant tasks.
- **Strict schema compliance**:
  - Top-level keys: `$schema` (`"./schemas/tasks.schema.json"`), `tasks` (non-empty array).
  - Required per task: `id` (`^[A-Za-z0-9_-]+$`, e.g. `T001`), `title`, `description`, `acceptance_criteria` (non-empty array), `status` (`"pending"`).
  - Optional per task: `max_attempts` (integer >= 1), `human_notes` (string).
  - Do **not** add unknown fields (`additionalProperties: false`).
  - Do **not** overwrite runner-managed fields (`attempts`, `completed_at`, `blocked_reason`, `result`, `base_commit`, `commit`) on existing completed tasks unless intentionally resetting.

## Step 3: Review with User & Validate

1. Present the proposed task list (`id`, `title`, key files, dependencies) or confirm edits before overwriting an existing `tasks.json` that already has `done`/`blocked` history.
2. Write `.harness/tasks.json`.
3. Validate by running `npm --prefix .harness run dry-run` (or validating JSON against `.harness/schemas/tasks.schema.json`).
