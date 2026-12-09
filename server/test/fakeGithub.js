// A tiny in-memory stand-in for the GitHub Contents API (GET/PUT a file),
// with knobs to make the next requests fail the ways the real one does.
const crypto = require('crypto');

function createFakeGithub() {
  const files = new Map(); // path -> text
  const commits = [];
  const faults = []; // queue of 'conflict' | 'network' | 'server'

  const sha = text => crypto.createHash('sha1').update(text).digest('hex');
  const json = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const match = /^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(u.pathname);
    if (!match) return json(404, { message: 'Not Found' });
    const path = match[1].split('/').map(decodeURIComponent).join('/');
    const method = init.method || 'GET';

    if (method === 'PUT' && faults.length) {
      const fault = faults.shift();
      if (fault === 'network') throw new Error('socket hang up');
      if (fault === 'server') return json(502, { message: 'Bad Gateway' });
      if (fault === 'conflict') return json(409, { message: 'is at abc but expected def' });
    }

    if (method === 'GET') {
      if (!files.has(path)) return json(404, { message: 'Not Found' });
      const text = files.get(path);
      return json(200, { sha: sha(text), content: Buffer.from(text, 'utf8').toString('base64') });
    }

    if (method === 'PUT') {
      const body = JSON.parse(init.body);
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      const current = files.has(path) ? files.get(path) : null;
      if (current !== null && !body.sha) return json(422, { message: '"sha" wasn\'t supplied.' });
      if (current !== null && body.sha !== sha(current)) return json(409, { message: 'does not match' });
      if (current === null && body.sha) return json(409, { message: 'no such file' });
      files.set(path, text);
      commits.push({ path, message: body.message });
      return json(current === null ? 201 : 200, { content: { sha: sha(text) } });
    }
    return json(405, { message: 'Method Not Allowed' });
  }

  return { fetch, files, commits, faults };
}

module.exports = { createFakeGithub };
