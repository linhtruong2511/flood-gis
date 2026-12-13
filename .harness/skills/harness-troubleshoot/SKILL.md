---
name: harness-troubleshoot
description: Diagnose blocked or failed tasks in .harness/, inspect task_runs.json and logs/, apply human_notes or fixes, and safely retry or reset checkpoints.
---

# Troubleshoot & Recover `.harness` Runs

Use this skill when a task in `.harness/tasks.json` becomes `"blocked"`, fails verification, or needs a checkpoint rollback.

## Step 1: Inspect the Failure

1. Read `.harness/tasks.json` for the blocked task's `blocked_reason`, `attempts`, and `result`.
2. Read the latest matching entries in `.harness/task_runs.json` (`outcome`, `agent_output`, `observed_changes`, `denials`, `verify`, `raw_text`).
3. If needed, inspect the raw stream log in `.harness/logs/<timestamp>/<sessionId>.jsonl` to see which tool calls failed or timed out.

## Step 2: Classify & Fix Root Cause

- **`invalid_output` / crash**: Check if `agy` or `claude` exited early, lacked permissions, or hit a schema issue.
- **Denied tool calls (`denials`)**: Update `config.js` (`permissions.allow` for Claude, or `agy.mode` / `dangerouslySkipPermissions` for Antigravity) or adjust the task instructions so the agent uses allowed commands (e.g. `docker compose exec -T ...`).
- **`verify_failed` / `error`**: Read `verify.output_tail` or `agent_output.error`. Either fix an environment issue (e.g. start stopped Docker containers) or add concrete guidance in the task's `human_notes`.
- **`needs_human`**: Resolve the missing credential, dependency, or design decision, and document the answer in `human_notes`.

## Step 3: Retry or Reset Safely

- **Retry only the blocked task** (after fixing the cause and optionally adding `human_notes`):
  ```bash
  npm --prefix .harness run only -- <TASK_ID>
  # or with explicit agent:
  npm --prefix .harness run agy -- --only <TASK_ID>
  ```
- **Reset a task (and all later tasks) to its pre-task git checkpoint**:
  ```bash
  npm --prefix .harness run reset -- <TASK_ID>
  ```
  `checkpoint.js` commits any uncommitted changes to a `backup/<timestamp>` branch before running `git reset --hard`.
- **Reset everything back to baseline**:
  ```bash
  npm --prefix .harness run reset:all
  ```
