// Observe what ACTUALLY changed in the workspace during an attempt, independent of what the
// agent claims in its report. Compares content hashes before/after.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SKIP_DIRS = new Set(["node_modules", ".git"]);
const MAX_HASH_BYTES = 2 * 1024 * 1024;

function snapshot(root) {
  const files = new Map(); // relative path (forward slashes) -> fingerprint
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join("/");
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
