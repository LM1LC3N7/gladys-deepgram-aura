// -----------------------------------------------------------------------------
// FileStore on a real temporary directory: the count reaches the disk through
// a temporary file synced, a rename, and a sync of the directory (without it
// the rename may be lost on a power cut).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore } from '../src/store.js';
import { CONFIG, SECOND, lastStatus, makeApp } from './helpers/app.js';

test('save: temporary file synced, renamed, then the directory synced; mode 0600', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'deepgram-aura-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const events = [];
  const fs = {
    readFile,
    rename: async (from, to) => {
      events.push([
        'rename',
        from === join(dir, 'deepgram-aura.json.tmp') && to === join(dir, 'deepgram-aura.json'),
      ]);
      return rename(from, to);
    },
    open: async (path, ...args) => {
      const handle = await open(path, ...args);
      const kind = path === dir ? 'dir' : 'file';
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        events.push(['sync', kind]);
        return sync();
      };
      return handle;
    },
  };
  const store = new FileStore({ dir, fs });
  await store.save({ usage: { day: '2026-11-11', used: 42 } });
  assert.deepEqual(events, [
    ['sync', 'file'],
    ['rename', true],
    ['sync', 'dir'],
  ]);
  assert.deepEqual(await store.load(), { usage: { day: '2026-11-11', used: 42 } });
  assert.deepEqual(await readdir(dir), ['deepgram-aura.json']);
  assert.equal((await stat(join(dir, 'deepgram-aura.json'))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(join(dir, 'deepgram-aura.json'), 'utf8')).usage.used, 42);
});

/** An injected fs whose readFile answers `read`; every write or move is recorded. */
function fakeFs(read) {
  const calls = [];
  return {
    calls,
    readFile: async (path) => {
      calls.push(['readFile', path]);
      return read();
    },
    rename: async (from, to) => {
      calls.push(['rename', from, to]);
      throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
    },
    open: async (path) => {
      calls.push(['open', path]);
      throw new Error('never written in these tests');
    },
  };
}

const fsError = (code) => () => {
  throw Object.assign(new Error(code), { code });
};

test('load: an unreadable /data (EACCES, EIO, over 1 MB) is never taken for an empty one', async () => {
  // Whatever the user running the tests (root reads a file in mode 000).
  for (const [read, reason] of [
    [fsError('EACCES'), 'EACCES'],
    [fsError('EIO'), 'EIO'],
    [fsError('EISDIR'), 'EISDIR'],
    [() => 'x'.repeat(1024 * 1024 + 1), 'too large'],
  ]) {
    const fs = fakeFs(read);
    const store = new FileStore({ dir: '/nowhere', fs });
    await assert.rejects(store.load(), (err) => {
      assert.equal(err.name, 'StoreUnreadable', reason);
      assert.match(err.message, new RegExp(reason));
      return true;
    });
    assert.deepEqual(
      fs.calls.map(([op]) => op),
      ['readFile'],
      `${reason}: nothing moved nor written`,
    );
  }
  // Missing: empty (first start).
  assert.deepEqual(
    await new FileStore({ dir: '/nowhere', fs: fakeFs(fsError('ENOENT')) }).load(),
    {},
  );
  // Unparsable and cannot be set aside: unreadable, not empty.
  const torn = fakeFs(() => '{"usage": [[1, 2');
  await assert.rejects(new FileStore({ dir: '/nowhere', fs: torn }).load(), /unreadable \(EROFS\)/);
  assert.deepEqual(
    torn.calls.map(([op]) => op),
    ['readFile', 'rename'],
  );
});

test('the app on a FileStore whose /data is EACCES: reserve budget only, never overwritten, read again', async () => {
  const fs = fakeFs(fsError('EACCES'));
  const { gladys, dg, clock } = await makeApp({
    store: new FileStore({ dir: '/nowhere', fs }),
    config: { ...CONFIG, daily_char_limit: 10_000 },
  });
  const long = 'x'.repeat(450);
  assert.match(lastStatus(gladys)[1], /only a reserve budget of 1000 characters/);
  assert.equal((await gladys.fake.ttsSynthesize(`a${long}`, 'en')).success, true);
  assert.equal((await gladys.fake.ttsSynthesize(`b${long}`, 'en')).success, true);
  assert.match((await gladys.fake.ttsSynthesize(`c${long}`, 'en')).error, /reserve budget/);
  assert.equal(dg.calls.length, 2);
  await clock.advance(10 * SECOND);
  const ops = fs.calls.map(([op]) => op);
  assert.deepEqual(ops, ['readFile', 'readFile'], 'read again in 10 s, never written');
});
