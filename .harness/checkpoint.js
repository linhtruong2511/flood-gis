// Checkpoints for the workspace (src/), built on a git repo that lives INSIDE src/ (src/.git).
// It is separate from anything else you may have: this repo only tracks the generated code.
//
//   - before the first task: a "baseline" commit (tag harness-baseline)
//   - before each task:      its start commit is stored in tasks.json (base_commit)
//   - after each done task:  one commit
//   - reset:                 the current state is ALWAYS saved to a backup/<time> branch first

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const BASELINE_TAG = "harness-baseline";
const GIT_CONFIG = ["-c", "user.name=my-harness", "-c", "user.email=harness@local", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false"];

class Checkpoints {
  constructor(workspace) {
    this.dir = workspace;
  }

  git(args, { allowFail = false } = {}) {
    const r = spawnSync("git", [...GIT_CONFIG, ...args], { cwd: this.dir, encoding: "utf8" });
    if (r.error) throw new Error(`git is not available: ${r.error.message}`);
    if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim()}`);
    return r;
  }

  /** Create the repo + baseline on first use. Safe to call every run. */
  ensure() {
    if (!fs.existsSync(path.join(this.dir, ".git"))) {
      this.git(["init", "-q"]);
      fs.appendFileSync(path.join(this.dir, ".git", "info", "exclude"), "node_modules/\n"); // keeps src/ itself clean
      this.commitAll("harness baseline (state before the first task)");
      this.git(["tag", BASELINE_TAG]);
    } else if (!this.baseline()) {
      this.git(["tag", BASELINE_TAG, "HEAD"]);
    }
  }

  head() {
    return this.git(["rev-parse", "HEAD"]).stdout.trim();
  }

  baseline() {
    const r = this.git(["rev-parse", "-q", "--verify", `refs/tags/${BASELINE_TAG}^{commit}`], { allowFail: true });
    return r.status === 0 ? r.stdout.trim() : null;
  }

  exists(commit) {
    return this.git(["cat-file", "-e", `${commit}^{commit}`], { allowFail: true }).status === 0;
  }

  describe(commit) {
    return this.git(["log", "-1", "--format=%h %s", commit]).stdout.trim();
  }

  isDirty() {
    return this.git(["status", "--porcelain"]).stdout.trim().length > 0;
  }

  commitAll(message) {
    this.git(["add", "-A"]);
    this.git(["commit", "-q", "--allow-empty", "-m", message]);
    return this.head();
  }

  /**
   * Make the workspace identical to `commit`. Nothing is lost: uncommitted work is committed first,
   * and the previous tip is kept on a new backup/<timestamp> branch.
   */
  resetTo(commit) {
    const hadUncommitted = this.isDirty();
    if (hadUncommitted) this.commitAll("harness: backup of uncommitted work before reset");
    let backupBranch = null;
    if (this.head() !== commit) {
      backupBranch = `backup/${new Date().toISOString().replace(/[:.]/g, "-")}`;
      this.git(["branch", backupBranch]);
    }
    this.git(["reset", "-q", "--hard", commit]);
    return { backupBranch, hadUncommitted };
  }
}

module.exports = { Checkpoints };
