// JSON persistence: tasks.json (task list + status) and task_runs.json (history of every attempt).
// Both are validated; writes are atomic (temp file + rename) so a crash can't leave half a file.

const fs = require("fs");
const Ajv = require("ajv");

const ajv = new Ajv({ allErrors: true });

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`cannot read ${file}: ${err.message}`);
  }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function formatErrors(errors) {
  return (errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
}

/** Load a JSON schema file; returns { schema, validate(data) -> string|null (error text) }. */
function loadSchema(file) {
  const schema = readJson(file);
  const check = ajv.compile(schema);
  return { schema, validate: (data) => (check(data) ? null : formatErrors(check.errors)) };
}

class TaskStore {
  constructor(file, schemaFile) {
    this.file = file;
    const { validate } = loadSchema(schemaFile);
    this.data = readJson(file);
    const err = validate(this.data);
    if (err) throw new Error(`${file} does not match its schema: ${err}`);
    const ids = new Set();
    for (const t of this.data.tasks) {
      if (ids.has(t.id)) throw new Error(`${file}: duplicate task id "${t.id}"`);
      ids.add(t.id);
    }
  }

  get tasks() {
    return this.data.tasks;
  }

  save() {
    writeJsonAtomic(this.file, this.data);
  }
}

class RunLog {
  constructor(file) {
    this.file = file;
  }

  append(record) {
    let data = { runs: [] };
    if (fs.existsSync(this.file)) {
      data = readJson(this.file); // throws on corrupt JSON instead of overwriting history
      if (!Array.isArray(data.runs)) throw new Error(`${this.file}: expected { "runs": [...] }`);
    }
    data.runs.push(record);
    writeJsonAtomic(this.file, data);
  }
}

module.exports = { TaskStore, RunLog, loadSchema, readJson };
