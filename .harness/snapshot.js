// Observe what ACTUALLY changed in the workspace during an attempt, independent of what the
// agent claims in its report. Compares content hashes before/after.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { matchesAny } = require("./sensors");

const SKIP_DIRS = new Set(["node_modules", ".git"]);
const MAX_HASH_BYTES = 2 * 1024 * 1024;

function snapshot(root, { ignorePatterns = [] } = {}) {
  const files = new Map(); // relative path (forward slashes) -> fingerprint
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (ignorePatterns.length && matchesAny(`${rel}/`, ignorePatterns)) continue;
        walk(full);
      } else if (entry.isFile()) {
        if (ignorePatterns.length && matchesAny(rel, ignorePatterns)) continue;
        const stat = fs.statSync(full);
        files.set(
          rel,
          stat.size <= MAX_HASH_BYTES
            ? crypto.createHash("sha1").update(fs.readFileSync(full)).digest("hex")
            : `big:${stat.size}:${stat.mtimeMs}`,
        );
      }
    }
  })(root);
  return files;
}

function diffSnapshots(before, after) {
  const created = [];
  const modified = [];
  const deleted = [];
  for (const [file, fp] of after) {
    if (!before.has(file)) created.push(file);
    else if (before.get(file) !== fp) modified.push(file);
  }
  for (const file of before.keys()) if (!after.has(file)) deleted.push(file);
  return { created: created.sort(), modified: modified.sort(), deleted: deleted.sort() };
}

module.exports = { snapshot, diffSnapshots };
