// -----------------------------------------------------------------------------
// The app on a REAL moving clock (sped up 20 or 10 times): an unreadable /data
// read again every 10 s (never early, a little late under load at most), a
// synthesis aborted at 25 s, nothing left running after stop; a hung read of
// /data waited 2 s, a hung write 1 s, then the real reserve budget.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DeepgramAuraApp } from '../src/app.js';
import { createMemoryStore } from '../src/store.js';
import { realClock, waitFor } from './helpers/clock.js';
import { CONFIG, MP3, SELECTOR, fakeSpeech, hangUntilAbort, memoryLogger } from './helpers/app.js';

const SPEED = 20;

test('real clock: /data read again every 10 s; a request aborted at 25 s; nothing after stop', async (t) => {
  const clock = realClock({ speed: SPEED });
  const store = createMemoryStore();
  store.unreadable = true;
  const reads = [];
  const load = store.load;
  store.load = () => {
    reads.push(clock.monotonic());
    return load();
  };
  const dg = fakeSpeech(hangUntilAbort);
  const gladys = createFakeGladys({ selector: SELECTOR, config: CONFIG });
  const app = new DeepgramAuraApp({
    gladys,
    store,
    createSpeech: dg.create,
    logger: memoryLogger(),
    now: clock.monotonic,
    wallNow: clock.now,
    timers: clock.timers,
  });
  t.after(async () => {
    await Promise.race([app.stop(), new Promise((resolve) => setTimeout(resolve, 500))]);
    clock.close();
  });
  await app.start();
  const started = clock.monotonic();
  let answeredAt;
  const ack = gladys.fake.ttsSynthesize('Hello', 'en').then((r) => {
    answeredAt = clock.monotonic();
    return r;
  });
  await waitFor(() => reads.length >= 4, '4 reads of /data', 10_000);
  const gaps = reads.slice(1).map((at, i) => at - reads[i]);
  for (const gap of gaps) assert.ok(gap >= 9_900 && gap <= 15_000, `gap ${gap}`);
  // The hanging request: aborted at 25 s (never early), well before the 30 s of Gladys.
  const result = await ack;
  const took = answeredAt - started;
  assert.equal(result.success, false);
  assert.ok(took >= 24_900 && took <= 29_000, `took ${took}`);
  assert.equal(dg.calls[0].signal.aborted, true);

  await app.stop();
  const count = reads.length;
  await new Promise((resolve) => setTimeout(resolve, 1500)); // 30 s simulated
  assert.equal(reads.length, count, 'no read after stop');
  assert.equal(clock.live, 0, 'no timer left');
});

/** Rejects after `ms` real milliseconds: a test fails, never hangs. */
const bounded = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timed out: ${what}`)), ms).unref(),
    ),
  ]);

/**
 * The app on a real clock (10 times faster: 1 s simulated = 100 ms real, a
 * real budget for each wait) with the real reserve budget (1,000 characters):
 * three announcements of 451 characters; the time from each ask to its
 * request is measured on the app's own clock, before any answer.
 */
async function reserveScenario(t, store) {
  const clock = realClock({ speed: 10 });
  const sentAt = [];
  const dg = fakeSpeech(() => {
    sentAt.push(clock.monotonic());
    return { audio: MP3 };
  });
  const gladys = createFakeGladys({ selector: SELECTOR, config: CONFIG });
  const app = new DeepgramAuraApp({
    gladys,
    store,
    createSpeech: dg.create,
    logger: memoryLogger(),
    now: clock.monotonic,
    wallNow: clock.now,
    timers: clock.timers,
  });
  t.after(async () => {
    await Promise.race([app.stop(), new Promise((resolve) => setTimeout(resolve, 500))]);
    clock.close();
  });
  await app.start();
  const askedAt = [];
  const acks = [];
  for (const c of 'abc') {
    askedAt.push(clock.monotonic());
    acks.push(
      await bounded(gladys.fake.ttsSynthesize(`${c}${'x'.repeat(450)}`, 'en'), 10_000, `ask ${c}`),
    );
  }
  return { app, dg, clock, sentAt, askedAt, acks };
}

test('real clock: a hung first read of /data holds an announcement 2 s, then the reserve budget holds', async (t) => {
  const store = createMemoryStore({ usage: [[Date.now(), 9_000]] });
  store.hang = true;
  const { dg, sentAt, askedAt, acks } = await reserveScenario(t, store);
  assert.deepEqual(
    acks.map((a) => a.success),
    [true, true, false],
  );
  assert.match(acks[2].error, /reserve budget of 1000 characters/);
  assert.equal(dg.calls.length, 2);
  assert.equal(sentAt.length, 2, 'both requests left before the gaps are read');
  for (const [i, at] of sentAt.entries()) {
    const waited = at - askedAt[i];
    assert.ok(waited >= 1_990 && waited <= 6_000, `read waited ${waited} ms`);
  }
});

test('real clock: a hung write of /data holds an announcement 1 s, then the reserve budget holds', async (t) => {
  const store = createMemoryStore();
  store.save = () => new Promise(() => {});
  const { app, dg, sentAt, askedAt, acks } = await reserveScenario(t, store);
  assert.deepEqual(
    acks.map((a) => a.success),
    [true, true, false],
  );
  assert.match(acks[2].error, /reserve budget of 1000 characters/);
  assert.equal(dg.calls.length, 2);
  assert.equal(sentAt.length, 2, 'both requests left before the gaps are read');
  for (const [i, at] of sentAt.entries()) {
    const waited = at - askedAt[i];
    assert.ok(waited >= 990 && waited <= 4_000, `write waited ${waited} ms`);
  }
  assert.equal(app.used(), 902);
});
