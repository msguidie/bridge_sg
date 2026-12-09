// ═══════════════════════════════════════════════════════════
// Minimal GitHub Contents API client for replay storage
//Mirrored from 08162026-main/server/replayGithub.js
// Env vars: REPLAY_GITHUB_TOKEN, REPLAY_GITHUB_REPO, REPLAY_GITHUB_BRANCH, REPLAY_GITHUB_DIR
// ═══════════════════════════════════════════════════════════

const API_ROOT = 'https://api.github.com';
// A hung request would otherwise stall the replay queue and the account sync forever.
const REQUEST_TIMEOUT_MS = 15000;

class GithubApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
    this.body = body;
  }
}

function encodeJson(json) {
  return Buffer.from(JSON.stringify(json), 'utf8').toString('base64');
}

function decodeJson(base64Content) {
  return JSON.parse(Buffer.from(String(base64Content || ''), 'base64').toString('utf8'));
}

function encodePath(path) {
  return String(path)
    .split('/')
    .filter(segment => segment.length > 0)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createClient(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  const token = env.REPLAY_GITHUB_TOKEN || '';
  const repo = env.REPLAY_GITHUB_REPO || '';
  const branch = env.REPLAY_GITHUB_BRANCH || 'main';
  const dir = env.REPLAY_GITHUB_DIR || 'replays';
  const enabled = !!(token && repo && fetchImpl);

  function headers() {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'singaporean-bridge-replay-store',
      'Content-Type': 'application/json',
    };
  }

  async function readBody(response) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  async function getFile(path) {
    if (!enabled) return null;
    const url = `${API_ROOT}/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`;
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: headers(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      const body = await readBody(response);
      throw new GithubApiError(response.status, `GET ${path} failed with ${response.status}`, body);
    }
    const body = await readBody(response);
    if (!body || typeof body.content !== 'string') {
      throw new GithubApiError(response.status, `GET ${path} returned no content`, body);
    }
    return { sha: body.sha, json: decodeJson(body.content) };
  }

  // `json` may also be the file's text, already serialized.
  async function putFile(path, json, message, sha) {
    if (!enabled) return { ok: false, disabled: true };
    const url = `${API_ROOT}/repos/${repo}/contents/${encodePath(path)}`;
    const payload = {
      message: message || `chore(replay): update ${path}`,
      content:
        typeof json === 'string' ? Buffer.from(json, 'utf8').toString('base64') : encodeJson(json),
      branch,
    };
    if (sha) payload.sha = sha;
    const response = await fetchImpl(url, {
      method: 'PUT',
      headers: headers(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 409 || response.status === 422) {
      const body = await readBody(response);
      return { ok: false, conflict: true, status: response.status, body };
    }
    if (!response.ok) {
      const body = await readBody(response);
      throw new GithubApiError(response.status, `PUT ${path} failed with ${response.status}`, body);
    }
    const body = await readBody(response);
    return { ok: true, sha: body?.content?.sha || null };
  }

  async function updateJson(path, mutate, message, config = {}) {
    if (!enabled) return { ok: false, disabled: true };
    const attempts = Number.isInteger(config.attempts) ? config.attempts : 3;
    const backoffMs = Number.isInteger(config.backoffMs) ? config.backoffMs : 250;
    let lastConflict = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const existing = await getFile(path);
      const next = await mutate(existing ? existing.json : null);
      if (next === null || next === undefined) return { ok: false, skipped: true };
      const result = await putFile(path, next, message, existing ? existing.sha : undefined);
      if (result.ok) return result;
      if (!result.conflict) return result;
      lastConflict = result;
      if (attempt < attempts - 1) await sleep(backoffMs * (attempt + 1));
    }
    return lastConflict || { ok: false, conflict: true };
  }

  return {
    enabled,
    repo,
    branch,
    dir,
    getFile,
    putFile,
    updateJson,
  };
}

let defaultClient = null;

function getClient() {
  if (!defaultClient) defaultClient = createClient();
  return defaultClient;
}

function resetClient() {
  defaultClient = null;
}

module.exports = {
  createClient,
  getClient,
  resetClient,
  GithubApiError,
  encodeJson,
  decodeJson,
};
