// ═══════════════════════════════════════════════════════════
// Persistence for accounts and games.
//
// Backend: the GitHub data repo when REPLAY_GITHUB_* is set (production),
// otherwise a local folder (DATA_DIR, default server/data/local) for
// development. Tests use the in-memory backend.
//
// Every write goes through ONE queue and runs on its own, so two commits never
// race each other. A write that fails (conflict, network, GitHub hiccup) is
// retried rather than dropped; game writes that still fail after the retries
// are parked and tried again every few minutes. flush() lets a shutting-down
// server finish what is queued.
// ═══════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const replayGithub = require('./replayGithub');

const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000, 30000];
const PARKED_RETRY_MS = 3 * 60 * 1000;

function log(message) {
  console.log(`[storage] ${message}`);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

// Objects with one list (players, games) are written one item per line, so
// the files stay readable and easy to edit by hand on GitHub.
function serialize(json) {
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const listKey = Object.keys(json).find(key => Array.isArray(json[key]));
    if (listKey) {
      const head = Object.keys(json)
        .filter(key => key !== listKey)
        .map(key => `${JSON.stringify(key)}:${JSON.stringify(json[key])}`);
      const items = json[listKey].map(item => JSON.stringify(item));
      const list = items.length ? `[\n${items.join(',\n')}\n]` : '[]';
      return `{${[...head, `${JSON.stringify(listKey)}:${list}`].join(',')}}\n`;
    }
  }
  return JSON.stringify(json);
}

// ── Backends: read(path) -> { json, sha } | null; write(path, json, message, sha?) ──
// write() resolves { ok: true } or { ok: false, conflict: true, status } and
// throws on anything else (network, server errors), which the queue retries.

function memoryBackend() {
  const files = new Map();
  return {
    kind: 'memory',
    files,
    async read(p) {
      if (!files.has(p)) return null;
      const text = files.get(p);
      return { sha: sha1(text), json: JSON.parse(text) };
    },
    async write(p, json, _message, sha) {
      const current = files.has(p) ? files.get(p) : null;
      if (sha ? current === null || sha1(current) !== sha : current !== null) {
        return { ok: false, conflict: true, status: sha ? 409 : 422 };
      }
      const text = serialize(json);
      files.set(p, text);
      return { ok: true, sha: sha1(text) };
    },
  };
}

function localBackend(rootDir) {
  const root = path.resolve(rootDir);
  const resolve = p => {
    const full = path.resolve(root, p);
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`path escapes data dir: ${p}`);
    return full;
  };
  const readText = full => {
    try {
      return fs.readFileSync(full, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  };
  return {
    kind: 'local',
    root,
    async read(p) {
      const text = readText(resolve(p));
      return text === null ? null : { sha: sha1(text), json: JSON.parse(text) };
    },
    async write(p, json, _message, sha) {
      const full = resolve(p);
      const current = readText(full);
      if (sha ? current === null || sha1(current) !== sha : current !== null) {
        return { ok: false, conflict: true, status: sha ? 409 : 422 };
      }
      const text = serialize(json);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(`${full}.tmp`, text);
      fs.renameSync(`${full}.tmp`, full);
      return { ok: true, sha: sha1(text) };
    },
  };
}

function githubBackend(client) {
  return {
    kind: 'github',
    async read(p) {
      return client.getFile(p);
    },
    async write(p, json, message, sha) {
      return client.putFile(p, serialize(json), message, sha);
    },
  };
}

// ── The store: one queue in front of a backend ──

// opts.retryDelaysMs / opts.parkedRetryMs exist for tests.
function createStorage(backend, dir = 'replays', opts = {}) {
  const retryDelays = opts.retryDelaysMs || RETRY_DELAYS_MS;
  const parkedRetryMs = opts.parkedRetryMs || PARKED_RETRY_MS;
  let tail = Promise.resolve();
  let running = 0;
  const parked = [];
  let parkedTimer = null;

  function filePath(relative) {
    return dir ? `${dir}/${relative}` : relative;
  }

  async function read(p) {
    return backend.read(p);
  }

  // Creates a file once. Retrying a create whose first attempt went through
  // (the answer was lost) finds the same file and counts as done.
  async function createFile(p, json, message) {
    const res = await backend.write(p, json, message);
    if (res && res.ok) return res;
    if (res && res.conflict) {
      const existing = await backend.read(p);
      if (existing && existing.json && json && existing.json.id === json.id) {
        return { ok: true, existed: true };
      }
      if (existing) {
        const err = new Error(`${p} already exists with other content`);
        err.permanent = true;
        throw err;
      }
      throw new Error(`creating ${p} hit a conflict (${res.status}); retrying`);
    }
    throw new Error(`creating ${p} failed`);
  }

  // Read, change, write back with the sha that was read. A conflict means
  // someone changed the file in between: throw so the queue reads it again.
  // mutate() returning null/undefined writes nothing.
  async function updateJson(p, mutate, message) {
    const existing = await backend.read(p);
    const next = mutate(existing ? existing.json : null);
    if (next === null || next === undefined) {
      return { ok: true, skipped: true, json: existing ? existing.json : null };
    }
    const res = await backend.write(p, next, message, existing ? existing.sha : undefined);
    if (res && res.ok) return { ok: true, json: next };
    throw new Error(`updating ${p} hit a conflict (${res && res.status}); retrying`);
  }

  function scheduleParked() {
    if (parkedTimer || parked.length === 0) return;
    parkedTimer = setTimeout(() => {
      parkedTimer = null;
      const jobs = parked.splice(0);
      for (const item of jobs) {
        log(`retrying parked write: ${item.label}`);
        enqueue(item.label, item.job, item.options).catch(() => {});
      }
    }, parkedRetryMs);
    if (typeof parkedTimer.unref === 'function') parkedTimer.unref();
  }

  // options.attempts: tries before giving up (default: all retry delays).
  // options.park: keep a job that gave up and try it again later.
  function enqueue(label, job, options = {}) {
    const attempts = Math.max(1, Math.min(options.attempts || retryDelays.length + 1, retryDelays.length + 1));
    running++;
    const run = async () => {
      try {
        for (let attempt = 1; ; attempt++) {
          try {
            return await job();
          } catch (err) {
            const last = attempt >= attempts || err.permanent;
            console.error(`[storage] ${label} attempt ${attempt}/${attempts} failed: ${err.message || err}`);
            if (last) {
              if (options.park && !err.permanent) {
                parked.push({ label, job, options });
                scheduleParked();
                log(`${label} parked; it is retried in a few minutes`);
              }
              throw err;
            }
            await sleep(retryDelays[attempt - 1]);
          }
        }
      } finally {
        running--;
      }
    };
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  }

  // Resolves once everything queued so far is written (or timeoutMs passed).
  async function flush(timeoutMs = 25000) {
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const done = tail.then(() => true);
    const finished = await Promise.race([done, timeout]);
    clearTimeout(timer);
    return finished;
  }

  function status() {
    return { backend: backend.kind, dir, queued: running, parked: parked.length };
  }

  return { backend, dir, path: filePath, read, createFile, updateJson, enqueue, flush, status };
}

// ── The process-wide store (configure() swaps it, e.g. in tests) ──

let current = null;

function fromEnv(env = process.env) {
  const client = replayGithub.createClient({ env });
  if (client.enabled) {
    log(`using GitHub ${client.repo}@${client.branch}/${client.dir}`);
    return createStorage(githubBackend(client), client.dir);
  }
  const root = env.DATA_DIR || path.join(__dirname, 'data', 'local');
  log(`GitHub not configured: using local folder ${root}`);
  return createStorage(localBackend(root), env.REPLAY_GITHUB_DIR || 'replays');
}

function get() {
  if (!current) current = fromEnv();
  return current;
}

function configure(options = {}) {
  const dir = options.dir ?? 'replays';
  if (options.backend) current = createStorage(options.backend, dir, options);
  else if (options.memory) current = createStorage(memoryBackend(), dir, options);
  else if (options.localDir) current = createStorage(localBackend(options.localDir), dir, options);
  else if (options.github) current = createStorage(githubBackend(options.github), options.github.dir, options);
  else current = fromEnv(options.env);
  return current;
}

module.exports = {
  get,
  configure,
  createStorage,
  memoryBackend,
  localBackend,
  githubBackend,
  serialize,
  RETRY_DELAYS_MS,
};
