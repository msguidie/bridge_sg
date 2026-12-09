const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../storage');
const replayGithub = require('../replayGithub');
const { createFakeGithub } = require('./fakeGithub');

const FAST = { retryDelaysMs: [5, 5, 5, 5], parkedRetryMs: 30 };

function githubStore(fake) {
  const client = replayGithub.createClient({
    env: { REPLAY_GITHUB_TOKEN: 't', REPLAY_GITHUB_REPO: 'me/data', REPLAY_GITHUB_DIR: 'replays' },
    fetch: fake.fetch,
  });
  return storage.createStorage(storage.githubBackend(client), 'replays', FAST);
}

test('writes run one at a time, in order', async () => {
  const store = storage.createStorage(storage.memoryBackend(), 'replays', FAST);
  const log = [];
  const job = (name, ms) => async () => {
    log.push(`start ${name}`);
    await new Promise(r => setTimeout(r, ms));
    log.push(`end ${name}`);
  };
  await Promise.all([store.enqueue('a', job('a', 20)), store.enqueue('b', job('b', 1)), store.enqueue('c', job('c', 5))]);
  assert.deepEqual(log, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});

test('a conflicting commit is retried instead of being skipped (the lost-replay bug)', async () => {
  const fake = createFakeGithub();
  const store = githubStore(fake);
  // The real failure: another commit lands first and this create gets a 409.
  fake.faults.push('conflict', 'network', 'server');
  await store.enqueue('game', () => store.createFile('replays/s1/game-1-a.json', { id: 'game-1-a', x: 1 }, 'game'));
  assert.ok(fake.files.has('replays/s1/game-1-a.json'), 'the game file was written in the end');
  assert.equal(JSON.parse(fake.files.get('replays/s1/game-1-a.json')).x, 1);
});

test('creating a file twice (lost answer, retried) counts as done, other content is refused', async () => {
  const fake = createFakeGithub();
  const store = githubStore(fake);
  await store.enqueue('one', () => store.createFile('replays/x.json', { id: 'same' }, 'm'));
  const again = await store.enqueue('two', () => store.createFile('replays/x.json', { id: 'same' }, 'm'));
  assert.equal(again.existed, true);
  await assert.rejects(store.enqueue('three', () => store.createFile('replays/x.json', { id: 'other' }, 'm')));
  assert.equal(JSON.parse(fake.files.get('replays/x.json')).id, 'same');
});

test('updateJson re-reads after a conflict so a change made meanwhile is kept', async () => {
  const fake = createFakeGithub();
  const store = githubStore(fake);
  await store.enqueue('init', () =>
    store.updateJson('replays/players.json', () => ({ v: 2, players: [{ username: 'A' }] }), 'init'),
  );
  // Someone edits the file by hand between our read and our write.
  let first = true;
  await store.enqueue('add B', () =>
    store.updateJson(
      'replays/players.json',
      current => {
        if (first) {
          first = false;
          fake.files.set('replays/players.json', JSON.stringify({ v: 2, players: [] })); // A deleted by hand
        }
        return { v: 2, players: [...current.players, { username: 'B' }] };
      },
      'add B',
    ),
  );
  const saved = JSON.parse(fake.files.get('replays/players.json'));
  assert.deepEqual(saved.players.map(p => p.username), ['B'], 'the hand deletion of A stuck');
});

test('a game write that keeps failing is parked and stored later', async () => {
  const fake = createFakeGithub();
  const store = githubStore(fake);
  fake.faults.push('server', 'server', 'server', 'server', 'server');
  await assert.rejects(
    store.enqueue('game', () => store.createFile('replays/g.json', { id: 'g' }, 'g'), { park: true }),
  );
  assert.equal(store.status().parked, 1);
  await new Promise(r => setTimeout(r, 120));
  await store.flush(1000);
  assert.ok(fake.files.has('replays/g.json'));
  assert.equal(store.status().parked, 0);
});

test('flush waits for queued writes', async () => {
  const store = storage.createStorage(storage.memoryBackend(), 'replays', FAST);
  let done = false;
  store.enqueue('slow', async () => {
    await new Promise(r => setTimeout(r, 30));
    done = true;
  });
  assert.equal(await store.flush(1000), true);
  assert.equal(done, true);
});

test('lists are written one item per line so they are easy to edit by hand', () => {
  const text = storage.serialize({ v: 2, players: [{ username: 'A' }, { username: 'B' }] });
  assert.equal(text, '{"v":2,"players":[\n{"username":"A"},\n{"username":"B"}\n]}\n');
  assert.deepEqual(JSON.parse(text).players.length, 2);
  assert.equal(storage.serialize({ v: 2, games: [] }), '{"v":2,"games":[]}\n');
});
