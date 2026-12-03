// -----------------------------------------------------------------------------
// The provider end to end through the SDK's fake Gladys, with a scripted
// Deepgram and the virtual clock: voices, text bound, cache, daily limit, pauses,
// refusals, queue, configuration and /data failures, status, secrets.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { charsOf, cleanText, prints, reserveOf } from '../src/app.js';
import { SpeechError, classifyStatus } from '../src/deepgram.js';
import { FileStore, createMemoryStore } from '../src/store.js';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testClock } from './helpers/clock.js';
import {
  CONFIG,
  HOUR,
  KEY,
  KEY_2,
  MINUTE,
  MP3,
  SECOND,
  SELECTOR,
  START,
  VOICE_DE,
  VOICE_EN,
  VOICE_FR,
  fakeSpeech,
  hangUntilAbort,
  lastStatus,
  makeApp,
  settle,
} from './helpers/app.js';

const AUDIO = `audio/mpeg;base64,${MP3.toString('base64')}`;
// Errors built as the real client builds them from a status (classifyStatus).
const status = (code) => () => {
  throw classifyStatus(code);
};
const refused = status(401);
const throttled = (retryAfterMs) => () => {
  throw new SpeechError('throttled', { status: 429, code: 'HTTP 429', retryAfterMs });
};
const LIMITED = { ...CONFIG, daily_char_limit: 1000 };
/** The characters of a /data `usage` ([wall time, characters] per minute). */
const total = (usage) => (usage ?? []).reduce((sum, [, chars]) => sum + chars, 0);

test('a text becomes an MP3 clip in the Aura-2 voice of its language', async () => {
  const { gladys, dg } = await makeApp();
  const fr = await gladys.fake.ttsSynthesize('Bonjour', 'fr');
  assert.deepEqual(fr, { success: true, data: { audio: AUDIO } });
  await gladys.fake.ttsSynthesize('Hello', 'en-GB');
  await gladys.fake.ttsSynthesize('Hallo', 'DE');
  await gladys.fake.ttsSynthesize('Hola', 'es');
  await gladys.fake.ttsSynthesize('Unknown', null);
  assert.deepEqual(
    dg.calls.map((c) => [c.model, c.text]),
    [
      [VOICE_FR, 'Bonjour'],
      [VOICE_EN, 'Hello'],
      [VOICE_DE, 'Hallo'],
      [VOICE_EN, 'Hola'],
      [VOICE_EN, 'Unknown'],
    ],
  );
  // Only the text, the voice and the signal: nothing else reaches the client.
  assert.deepEqual(Object.keys(dg.calls[0]).sort(), [
    'model',
    'options',
    'signal',
    'text',
    'voice',
  ]);
  // One client for the same key, with the user agent of the module.
  assert.equal(dg.clients.length, 1);
  assert.deepEqual(dg.clients[0].options, { key: KEY, userAgent: 'gladys-deepgram-aura/test' });
  assert.deepEqual(lastStatus(gladys), [
    true,
    'Deepgram answered; 28 characters counted over the last 24 hours.',
  ]);
});

test('no voice chosen: the featured Aura-2 voice of each language', async () => {
  const { gladys, dg } = await makeApp({ config: { api_key: KEY } });
  await gladys.fake.ttsSynthesize('Salut', 'fr');
  await gladys.fake.ttsSynthesize('Hi', 'en');
  await gladys.fake.ttsSynthesize('Hallo', 'de');
  assert.deepEqual(
    dg.calls.map((c) => c.model),
    ['aura-2-agathe-fr', 'aura-2-thalia-en', 'aura-2-julius-de'],
  );
  const tested = await gladys.fake.action('test_voice', { language: 'fr' });
  assert.match(tested.data.message.fr, /voix aura-2-agathe-fr/);
  assert.match(tested.data.message.en, /voice aura-2-agathe-fr/);
});

test('a voice of another language is refused: a French text never goes to an English voice', async () => {
  for (const config of [
    { api_key: KEY, voice_fr: VOICE_EN },
    { api_key: KEY, voice_en: 'aura-asteria-en' },
    { api_key: KEY, voice_de: 'aura-2-hector-fr' },
    { api_key: KEY, voice_en: ` ${VOICE_EN.toUpperCase()} ` },
  ]) {
    const { gladys, dg } = await makeApp({ config });
    assert.equal((await gladys.fake.ttsSynthesize('Hi', 'en')).success, false);
    assert.equal(dg.calls.length, 0);
  }
  const spaced = await makeApp({ config: { api_key: KEY, voice_en: ` ${VOICE_EN} ` } });
  assert.equal((await spaced.gladys.fake.ttsSynthesize('Hi', 'en')).success, true);
  assert.equal(spaced.dg.calls[0].model, VOICE_EN);
});

test('control characters become spaces; the text is cut to its character bound; empty sends nothing', async () => {
  const { gladys, dg, logger } = await makeApp({ config: { ...CONFIG, max_text_chars: 100 } });
  await gladys.fake.ttsSynthesize(`a\u0000b\u001bc\nd ${'mot '.repeat(40)}`, 'en');
  const sent = dg.calls[0].text;
  assert.equal(sent.slice(0, 7), 'a b c\nd');
  assert.ok(charsOf(sent) <= 100);
  assert.ok(sent.endsWith('mot'), 'cut at a space');
  assert.ok(logger.lines.some((l) => /text cut to \d+ characters \(limit 100\)/.test(l)));
  // An accented letter is one character.
  await gladys.fake.ttsSynthesize('é'.repeat(180), 'fr');
  assert.equal(dg.calls[1].text, 'é'.repeat(100));
  const empty = await gladys.fake.ttsSynthesize(' \u0000 ', 'fr');
  assert.deepEqual(empty, { success: false, error: 'Rien à dire : le texte est vide.' });
  assert.equal(dg.calls.length, 2);
});

test('cleanText: forbidden code points become spaces; a cut never splits a character', () => {
  assert.equal(cleanText('a￾b￿c\uD800d', 1000).text, 'a b c d');
  assert.deepEqual(cleanText('ok 😀', 1000), { text: 'ok 😀', cut: false });
  const cut = cleanText(`${'x'.repeat(1999)}😀`, 2000).text;
  assert.equal(cut.length, 1999);
  // 😀 is one code point (two UTF-16 units): never half of it.
  assert.equal(cleanText('ab😀😀', 3).text, 'ab😀');
  assert.equal(charsOf('ab😀'), 3);
  // A space in the second half: cut there, never inside a word.
  assert.deepEqual(cleanText('aaaa bbbbbbbb', 8), { text: 'aaaa', cut: true });
  // A long word with no space in its second half is cut on the character bound.
  assert.equal(cleanText('a ' + 'x'.repeat(200), 100).text.length, 100);
});

test('the reservation is never below any count of the characters', () => {
  for (const text of ['Hello', 'Hé là', 'ab😀', '日本語', 'é'.repeat(1000)]) {
    assert.ok(reserveOf(text) >= charsOf(text), text);
    assert.ok(reserveOf(text) >= text.length, text);
    assert.equal(reserveOf(text), Buffer.byteLength(text, 'utf8'));
  }
});

test('the same text in the same voice is served from memory, not billed twice', async () => {
  const { gladys, dg, app, clock } = await makeApp();
  await gladys.fake.ttsSynthesize('Door open', 'en');
  const again = await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.deepEqual(again.data, { audio: AUDIO });
  assert.equal(dg.calls.length, 1);
  assert.equal(app.used(), 9);
  await gladys.fake.ttsSynthesize('Door open', 'fr'); // another voice
  assert.equal(dg.calls.length, 2);
  // 51 other texts: the first one is evicted (50 clips at most).
  for (let i = 0; i < 51; i += 1) await gladys.fake.ttsSynthesize(`Text ${i}`, 'en');
  await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.equal(dg.calls.length, 54);
  // Seven days later the clip is asked again.
  await gladys.fake.ttsSynthesize('Text 50', 'en');
  assert.equal(dg.calls.length, 54);
  await clock.advance(7 * 24 * HOUR + SECOND);
  await gladys.fake.ttsSynthesize('Text 50', 'en');
  assert.equal(dg.calls.length, 55);
});

test('another voice is another clip', async () => {
  const { gladys, dg } = await makeApp();
  await gladys.fake.ttsSynthesize('Door open', 'en');
  await gladys.fake.configUpdated({ ...CONFIG, voice_en: 'aura-2-luna-en' });
  await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.equal(dg.calls.length, 2);
  assert.equal(dg.calls[1].model, 'aura-2-luna-en');
});

test('the count follows dg-char-count: fewer given back, more added; absent, the reservation stays', async () => {
  let chars;
  const { gladys, app } = await makeApp({ dg: fakeSpeech(() => ({ audio: MP3, chars })) });
  // "Hé là" is 7 UTF-8 bytes reserved, 5 characters counted by Deepgram.
  chars = 5;
  await gladys.fake.ttsSynthesize('Hé là', 'fr');
  assert.equal(app.used(), 5);
  // Deepgram counted more than reserved: added, never lost.
  chars = 40;
  await gladys.fake.ttsSynthesize('abc', 'en');
  assert.equal(app.used(), 45);
  // No header: the reservation (UTF-8 bytes) stays.
  chars = undefined;
  await gladys.fake.ttsSynthesize('Ça', 'fr');
  assert.equal(app.used(), 48);
  assert.equal(total(app.snapshot().usage), 48);
});

test('invalid configuration: nothing sent, the reason in the status, the value never shown', async () => {
  const cases = [
    [{ api_key: 'short0123' }, 'not valid'],
    [{ api_key: `${KEY}\r\nX-Evil: 1` }, 'not valid'],
    [{ api_key: `${KEY.slice(0, 16)} ${KEY.slice(16)}x` }, 'not valid'],
    [{ api_key: 'é'.repeat(32) }, 'not valid'],
    [{ ...CONFIG, voice_fr: 'not-a-voice' }, 'Unknown voice'],
    [{ ...CONFIG, voice_fr: 'aura-2-thalia-en' }, 'Unknown voice'],
    [{ ...CONFIG, voice_en: 'aura-asteria-en' }, 'Unknown voice'],
    [{ ...CONFIG, voice_fr: `${VOICE_FR}\r\n` + 'x' }, 'Unknown voice'],
    [{ ...CONFIG, voice_fr: 12 }, 'Unknown voice'],
    [{ ...CONFIG, voice_de: [VOICE_DE] }, 'Unknown voice'],
    [{ ...CONFIG, default_language: 'es' }, 'Unknown default language.'],
    [{ ...CONFIG, daily_char_limit: '12.5' }, 'whole number'],
    [{ ...CONFIG, daily_char_limit: 199 }, 'whole number'],
    [{ ...CONFIG, daily_char_limit: '1000.0' }, 'whole number'],
    [{ ...CONFIG, daily_char_limit: '1e3' }, 'whole number'],
    [{ ...CONFIG, max_text_chars: 2001 }, 'maximum length'],
    [{ ...CONFIG, max_text_chars: '' }, null],
    [{}, 'Enter the API key of your Deepgram project'],
  ];
  for (const [config, reason] of cases) {
    const { gladys, dg } = await makeApp({ config });
    const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
    if (reason === null) {
      assert.equal(ack.success, true, 'empty means the default');
      continue;
    }
    assert.equal(ack.success, false);
    assert.equal(dg.calls.length, 0);
    const [connected, message] = lastStatus(gladys);
    assert.equal(connected, false);
    assert.ok(message.includes(reason), message);
    for (const value of Object.values(config)) {
      if ([KEY, VOICE_EN, VOICE_DE].includes(value)) continue;
      assert.ok(!message.includes(String(value)) && !ack.error.includes(String(value)));
    }
  }
});

test('a key refused by Deepgram (401): kept refused across a restart, a new key is tried, Test lifts it', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(refused);
  const first = await makeApp({ store, dg });
  const ack = await first.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, false);
  assert.match(ack.error, /Deepgram refused this API key/);
  await first.gladys.fake.ttsSynthesize('Hello again', 'en');
  assert.equal(dg.calls.length, 1, 'never sent again by itself');
  assert.equal(lastStatus(first.gladys)[0], false);
  // /data keeps two 8-bit prints of a salted hash, never a key.
  const saved = JSON.stringify(store.data);
  assert.ok(!saved.includes(KEY));
  assert.match(store.data.refused.salt, /^[0-9a-f]{32}$/);
  assert.equal(store.data.refused.fp.length, 2);
  assert.ok(store.data.refused.fp.every((n) => Number.isInteger(n) && n >= 0 && n <= 255));
  // Saving the same key again changes nothing.
  await first.gladys.fake.configUpdated({ ...CONFIG });
  await first.gladys.fake.ttsSynthesize('Hello 3', 'en');
  assert.equal(dg.calls.length, 1);
  await first.app.stop();

  // Restart with the same key: still refused, nothing sent.
  const second = await makeApp({ store, dg });
  assert.match(lastStatus(second.gladys)[1], /Deepgram refused this API key/);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, 1);
  // The Test button sends anyway; its success lifts the refusal.
  dg.answer = () => ({ audio: MP3 });
  const tested = await second.gladys.fake.action('test_voice', {});
  assert.equal(tested.success, true);
  assert.match(
    tested.data.message.en,
    new RegExp(`voice ${VOICE_EN}, \\d+ characters counted, 1 KB`),
  );
  assert.equal(dg.calls.length, 2);
  assert.equal(store.data.refused, null);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, 3);
  await second.app.stop();
});

test('a new key after a refusal is always tried; the old client is closed', async () => {
  const dg = fakeSpeech(refused);
  const { gladys } = await makeApp({ dg });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  dg.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: KEY_2 });
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, true);
  assert.equal(dg.calls.length, 2);
  assert.equal(dg.destroyed, 1);
  assert.equal(dg.calls[1].options.key, KEY_2);
});

/** Keys that differ from KEY only in their last 3 characters. */
function* candidates() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of abc)
    for (const b of abc) for (const c of abc) yield `${KEY.slice(0, 29)}${a}${b}${c}`;
}

test('a new key sharing both prints of a refused one is still tried in the same process', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  // Two prints coincide for about 1 key in 65,536: search a wider set.
  let twin;
  for (const key of candidates()) {
    for (const d of '0123456789') {
      const k = `${key}${d}`;
      const p = prints(salt, { key: k });
      if (p[0] === target[0] && p[1] === target[1]) {
        twin = k;
        break;
      }
    }
    if (twin) break;
  }
  assert.ok(twin, 'a double collision exists among 175,760 candidates');
  const store = createMemoryStore();
  const dg = fakeSpeech(refused);
  const { gladys, app } = await makeApp({ store, dg });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  // The salt of /data fixed to the one searched (a test only).
  app.refused = { salt, fp: target };
  dg.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: twin });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(dg.calls.length, 2);
});

test('after a restart, a new key sharing one print only is tried; sharing both, it waits for Test', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  let one;
  for (const key of candidates()) {
    const p = prints(salt, { key });
    if (key !== KEY && p[0] === target[0] && p[1] !== target[1]) {
      one = key;
      break;
    }
  }
  assert.ok(one);
  const store = createMemoryStore({ refused: { salt, fp: target } });
  const { gladys, dg } = await makeApp({ store, config: { ...CONFIG, api_key: one } });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(dg.calls.length, 1);
  // The refused key itself stays refused after the restart.
  const again = await makeApp({ store: createMemoryStore({ refused: { salt, fp: target } }) });
  assert.equal((await again.gladys.fake.ttsSynthesize('Hello', 'en')).success, false);
  assert.equal(again.dg.calls.length, 0);
  // A print in the old one-number shape is not ours: ignored.
  const old = await makeApp({ store: createMemoryStore({ refused: { salt, fp: target[0] } }) });
  assert.equal((await old.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
});

test('brute force: the two prints point at about 1 key in 65,536, never at one key', () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  let n = 0;
  let first = 0;
  for (const key of candidates()) {
    n += 1;
    if (prints(salt, { key })[0] === target[0]) first += 1;
  }
  // About n / 256 = 69 keys fit one print: it tells nothing of the key.
  assert.ok(first > n / 256 / 2 && first < (n / 256) * 2, `${first} of ${n}`);
});

test('each refusal draws a new salt', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(refused);
  const { gladys } = await makeApp({ store, dg });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const first = store.data.refused.salt;
  await gladys.fake.action('test_voice', {});
  assert.equal(dg.calls.length, 2);
  assert.notEqual(store.data.refused.salt, first);
});

test('a 403 is not a refusal of the key and does not pause', async () => {
  const dg = fakeSpeech(status(403));
  const { gladys, app } = await makeApp({ dg });
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /no access to this voice \(HTTP 403\)/);
  assert.match(lastStatus(gladys)[1], /not taken as refused/);
  assert.equal(app.used(), 5, 'not documented as not processed: stays counted');
  const again = await gladys.fake.ttsSynthesize('Hello 2', 'en');
  assert.match(again.error, /HTTP 403/);
  dg.answer = () => ({ audio: MP3 });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(dg.calls.length, 3);
  assert.equal(lastStatus(gladys)[0], true);
});

test('no credit (402): a pause on every path, said as such, kept across a restart, counted', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(status(402));
  const clock = testClock({ start: START });
  const first = await makeApp({ store, dg, clock });
  const ack = await first.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /not enough credit \(HTTP 402\).*before 10:01 \(UTC\)/);
  assert.match(lastStatus(first.gladys)[1], /not enough credit/);
  // Documented for speech to text only: may have been billed, stays counted.
  assert.equal(first.app.used(), 5);
  assert.equal(total(store.data.usage), 5);
  const tested = await first.gladys.fake.action('test_voice', {});
  assert.equal(tested.success, false);
  assert.equal(dg.calls.length, 1);
  assert.equal(store.data.pause.credit, true);
  await first.app.stop();
  const second = await makeApp({ store, dg, clock });
  assert.match(lastStatus(second.gladys)[1], /not enough credit/);
  await clock.advance(MINUTE + SECOND);
  dg.answer = () => ({ audio: MP3 });
  assert.equal((await second.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(store.data.pause, null);
});

test('throttled: a pause of 60 s doubled up to 1 h on every path, Retry-After up to 6 h', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(throttled());
  const { gladys, clock, app } = await makeApp({ store, dg });
  let ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /no request before 10:01 \(UTC\)/);
  assert.equal(lastStatus(gladys)[0], false);
  // During the pause: nothing sent, the Test button included.
  await clock.advance(59 * SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal((await gladys.fake.action('test_voice', {})).success, false);
  assert.equal(dg.calls.length, 1);
  await clock.advance(2 * SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, 2);
  assert.equal(app.pauseStep, 2 * MINUTE);
  // Doubling stops at 1 h.
  for (let i = 0; i < 8; i += 1) {
    await clock.advance(HOUR + SECOND);
    await gladys.fake.ttsSynthesize('Hello', 'en');
  }
  assert.equal(app.pauseStep, HOUR);
  // A Retry-After longer than the step is honored, never beyond 6 h.
  dg.answer = throttled(30 * HOUR);
  await clock.advance(HOUR + SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const calls = dg.calls.length;
  await clock.advance(6 * HOUR - MINUTE);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, calls);
  // Kept in /data (wall time and step).
  assert.ok(store.data.pause.until > clock.now());
  assert.equal(store.data.pause.step, HOUR);
  assert.equal(store.data.pause.credit, false);
  await clock.advance(2 * MINUTE);
  dg.answer = () => ({ audio: MP3 });
  ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, true);
  assert.equal(app.pauseStep, 0, 'a success resets the step');
  assert.equal(store.data.pause, null);
});

test('a server error pauses too; the pause survives a restart; a far future date is invalid', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(() => {
    throw new SpeechError('unavailable', { status: 503, code: 'HTTP 503' });
  });
  const clock = testClock({ start: START });
  const first = await makeApp({ store, dg, clock });
  await first.gladys.fake.ttsSynthesize('Hello', 'en');
  await first.app.stop();
  await clock.advance(30 * SECOND);
  const second = await makeApp({ store, dg, clock });
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, 1, 'still paused after the restart');
  await clock.advance(31 * SECOND);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.length, 2);
  await second.app.stop();

  const far = createMemoryStore({ pause: { until: clock.now() + 7 * HOUR, step: 60_000 } });
  const third = await makeApp({ store: far, dg: fakeSpeech(), clock });
  assert.equal((await third.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
});

test('the daily limit: counted before sending, refunded on a 413 only, kept on a 400, a 422 or a timeout', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech();
  const { gladys, clock, app } = await makeApp({ store, dg, config: LIMITED });
  let seenBefore;
  dg.answer = () => {
    seenBefore = total(store.data.usage);
    return { audio: MP3 };
  };
  await gladys.fake.ttsSynthesize('x'.repeat(400), 'en');
  assert.equal(seenBefore, 400, 'saved before the request left');
  dg.answer = () => ({ audio: MP3 });
  await gladys.fake.ttsSynthesize('y'.repeat(300), 'en');
  assert.equal(app.used(), 700);
  // A 400 is a refusal by its nature, but not documented as "not processed": kept.
  dg.answer = status(400);
  const invalid = await gladys.fake.ttsSynthesize('z'.repeat(50), 'en');
  assert.match(invalid.error, /Deepgram refused the request \(HTTP 400\)/);
  assert.equal(app.used(), 750);
  // A 413 is documented as "the audio file won't be created": given back.
  dg.answer = status(413);
  assert.match((await gladys.fake.ttsSynthesize('t'.repeat(50), 'en')).error, /HTTP 413/);
  assert.equal(app.used(), 750);
  // A 422 ("the model failed") may have been billed: kept, never sent again.
  dg.answer = status(422);
  await gladys.fake.ttsSynthesize('u'.repeat(50), 'en');
  assert.equal(app.used(), 800);
  assert.equal(dg.calls.length, 5);
  // A timeout may have been billed: kept.
  dg.answer = hangUntilAbort;
  const pending = gladys.fake.ttsSynthesize('w'.repeat(150), 'en');
  await settle();
  assert.equal(dg.calls.length, 6);
  await clock.advance(26 * SECOND);
  assert.match((await pending).error, /did not answer in time/);
  assert.equal(app.used(), 950);
  // Over the limit: refused before sending.
  dg.answer = () => ({ audio: MP3 });
  const calls = dg.calls.length;
  const over = await gladys.fake.ttsSynthesize('v'.repeat(51), 'fr');
  assert.match(over.error, /limite quotidienne de 1000 caractères est atteinte \(950 comptés/);
  assert.equal(dg.calls.length, calls);
  assert.equal((await gladys.fake.ttsSynthesize('v'.repeat(50), 'en')).success, true);
  assert.match(lastStatus(gladys)[1], /daily limit/);
  assert.equal(total(store.data.usage), 1000);
  // A sliding window: still full 14 hours later, free 24 hours after the counts.
  await clock.advance(14 * HOUR);
  assert.match((await gladys.fake.ttsSynthesize('s'.repeat(10), 'en')).error, /daily limit/);
  await clock.advance(10 * HOUR + MINUTE);
  assert.equal((await gladys.fake.ttsSynthesize('v'.repeat(500), 'en')).success, true);
  assert.equal(total(store.data.usage), 500);
});

test('24 hours sliding, not the UTC day: no reset at midnight, nor by a restart, nor by a wall clock jump', async () => {
  // 23:50 UTC: the limit reached just before midnight.
  const clock = testClock({ start: Date.UTC(2026, 10, 11, 23, 50, 0) });
  const store = createMemoryStore();
  const first = await makeApp({ store, clock, config: LIMITED });
  assert.equal((await first.gladys.fake.ttsSynthesize('a'.repeat(600), 'en')).success, true);
  await clock.advance(50 * SECOND);
  assert.equal((await first.gladys.fake.ttsSynthesize('b'.repeat(400), 'en')).success, true);
  // Midnight UTC passed: still full (a calendar day would allow 1,000 more).
  await clock.advance(15 * MINUTE);
  assert.match((await first.gladys.fake.ttsSynthesize('c'.repeat(10), 'en')).error, /daily limit/);
  await first.app.stop();
  // A restart: the count comes back from /data.
  const second = await makeApp({ store, clock, config: LIMITED });
  assert.equal(second.app.used(), 1000);
  assert.match((await second.gladys.fake.ttsSynthesize('c'.repeat(10), 'en')).error, /daily limit/);
  await second.app.stop();
  // The wall clock jumps two days ahead while the process runs (NTP, a VM
  // restored): the window stays on the monotonic clock.
  const jumped = { ...clock, now: () => clock.now() + 48 * HOUR };
  const third = await makeApp({ store, clock: jumped, config: LIMITED });
  assert.equal(third.app.used(), 0, 'a count 2 days old (by the wall clock) left at the restart');
  const fourth = await makeApp({ store: createMemoryStore(), clock: jumped, config: LIMITED });
  await fourth.gladys.fake.ttsSynthesize('d'.repeat(900), 'en');
  // Same process, wall clock thrown 3 days further: nothing freed.
  const shifted = { ...clock, now: () => clock.now() + 120 * HOUR };
  fourth.app.wallNow = shifted.now;
  assert.match(
    (await fourth.gladys.fake.ttsSynthesize('e'.repeat(200), 'en')).error,
    /daily limit/,
  );
  // The second count of a minute bucket lives 24 hours after IT, not after the first.
  await clock.advance(23 * HOUR + 59 * MINUTE);
  const fifth = await makeApp({ store: createMemoryStore(), clock, config: LIMITED });
  await fifth.gladys.fake.ttsSynthesize('f'.repeat(100), 'en');
  await clock.advance(50 * SECOND);
  await fifth.gladys.fake.ttsSynthesize('g'.repeat(200), 'en');
  assert.equal(fifth.app.buckets.length, 1, 'one bucket per minute');
  await clock.advance(24 * HOUR - 20 * SECOND);
  assert.equal(fifth.app.used(), 300, 'the bucket is not 24 hours past its last count');
  await clock.advance(40 * SECOND);
  assert.equal(fifth.app.used(), 0);
});

test('the limit reserves UTF-8 bytes (never fewer than the characters) without dg-char-count', async () => {
  const { gladys, app, dg } = await makeApp({ config: LIMITED });
  await gladys.fake.ttsSynthesize('Lumière allumée', 'fr');
  assert.equal(app.used(), 17);
  await gladys.fake.ttsSynthesize('客厅灯已打开', 'en');
  assert.equal(app.used(), 35);
  for (let i = 0; i < 100; i += 1) await gladys.fake.ttsSynthesize(`Été ${i} élevé`, 'fr');
  const billed = dg.calls.reduce((sum, c) => sum + reserveOf(c.text), 0);
  assert.equal(app.used(), billed);
  assert.ok(billed <= 1000, `${billed} billed`);
});

test('the count survives a restart; a connection never made is refunded', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 950]] });
  const dg = fakeSpeech(() => {
    throw new SpeechError('network', { code: 'ECONNREFUSED', sent: false });
  });
  const { gladys, app } = await makeApp({
    store,
    dg,
    config: { ...CONFIG, daily_char_limit: '1000' },
  });
  assert.equal(app.used(), 950);
  const ack = await gladys.fake.ttsSynthesize('x'.repeat(40), 'en');
  assert.match(ack.error, /could not be reached/);
  assert.equal(app.used(), 950);
  assert.equal((await gladys.fake.ttsSynthesize('x'.repeat(60), 'en')).success, false);
  assert.equal(dg.calls.length, 1);
});

test('/data: counts older than 24 hours dropped; a time ahead of the clock counted from now, never lost', async () => {
  const old = createMemoryStore({
    usage: [
      [START - 24 * HOUR - SECOND, 999_000],
      [START - 23 * HOUR, 300],
    ],
  });
  const a = await makeApp({ store: old });
  assert.equal(a.app.used(), 300, 'more than 24 hours ago does not count');
  assert.equal(total(old.data.usage), 300);
  await a.clock.advance(HOUR);
  assert.equal(a.app.used(), 0, 'its 24 hours have passed');
  // The clock is behind (no RTC, a VM restored): a count of /data two days
  // ahead is counted from now and kept 24 hours, never dropped, never days.
  const ahead = createMemoryStore({ usage: [[START + 48 * HOUR, 400]] });
  const b = await makeApp({ store: ahead, config: LIMITED });
  assert.equal(b.app.used(), 400);
  assert.equal((await b.gladys.fake.ttsSynthesize('x'.repeat(500), 'en')).success, true);
  assert.match((await b.gladys.fake.ttsSynthesize('y'.repeat(200), 'en')).error, /daily limit/);
  await b.clock.advance(23 * HOUR);
  assert.match((await b.gladys.fake.ttsSynthesize('y'.repeat(200), 'en')).error, /daily limit/);
  await b.clock.advance(HOUR + MINUTE);
  assert.equal((await b.gladys.fake.ttsSynthesize('y'.repeat(200), 'en')).success, true);
  assert.equal(total(ahead.data.usage), 200);
  // Foreign shapes are not counts.
  for (const usage of [
    { day: '2026-11-11', used: 999 },
    [[START, -5]],
    [[START, 1.5]],
    [['x', 10]],
    [[START, 10, 1]],
    [null],
    'abc',
  ]) {
    const c = await makeApp({ store: createMemoryStore({ usage }) });
    assert.equal(c.app.used(), 0, JSON.stringify(usage));
  }
  // More buckets than two days of minutes (a foreign file): kept as one, never lost.
  const many = Array.from({ length: 3000 }, (_, i) => [START - i * SECOND, 1]);
  const d = await makeApp({ store: createMemoryStore({ usage: many }) });
  assert.equal(d.app.used(), 3000);
  assert.equal(d.app.buckets.length, 1);
  // Counts older than 24 hours are never part of it.
  const mixed = [
    ...Array.from({ length: 2000 }, (_, i) => [START - i * SECOND, 1]),
    ...Array.from({ length: 1000 }, (_, i) => [START - 25 * HOUR - i * SECOND, 1]),
  ];
  const e = await makeApp({ store: createMemoryStore({ usage: mixed }) });
  assert.equal(e.app.used(), 2000);
});

test('2 requests in flight, 8 waiting, the next refused; a waiter gives up at the deadline', async () => {
  const releases = [];
  const dg = fakeSpeech((call) => {
    const aborted = hangUntilAbort(call);
    return Promise.race([
      aborted,
      new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
    ]);
  });
  const { gladys, clock } = await makeApp({ dg });
  const acks = [];
  for (let i = 0; i < 11; i += 1) acks.push(gladys.fake.ttsSynthesize(`Text ${i}`, 'en'));
  await settle();
  assert.equal(dg.calls.length, 2);
  const busy = await acks[10];
  assert.match(busy.error, /Too many announcements at once/);
  releases[0]();
  await settle();
  assert.equal(dg.calls.length, 3);
  await clock.advance(25 * SECOND);
  const results = await Promise.all(acks.slice(0, 10));
  assert.equal(results.filter((r) => r.success).length, 1);
  assert.ok(results.slice(3).every((r) => /did not answer in time/.test(r.error)));
  assert.equal(dg.calls.length, 3);
});

test('a request that hangs is aborted at 25 s, inside the 30 s of Gladys; never retried', async () => {
  const dg = fakeSpeech(hangUntilAbort);
  const { gladys, clock } = await makeApp({ dg });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(24 * SECOND);
  assert.equal(dg.calls[0].signal.aborted, false);
  await clock.advance(1 * SECOND + 1);
  assert.equal(dg.calls[0].signal.aborted, true);
  assert.equal((await pending).success, false);
  await clock.advance(HOUR);
  assert.equal(dg.calls.length, 1, 'a request that may have left is never sent again');
});

test('getConfig failing in connected: retried 5 s, 10 s, 20 s... without end, then ready', async () => {
  const gladys = createFakeGladys({ selector: SELECTOR, config: CONFIG });
  const real = gladys.getConfig.bind(gladys);
  let calls = 0;
  const tries = [];
  const clock = testClock({ start: START });
  gladys.getConfig = async () => {
    calls += 1;
    if (calls === 1) return real();
    tries.push(clock.monotonic());
    if (calls <= 4) throw new Error('503');
    return real();
  };
  const { dg } = await makeApp({ gladys, clock, connect: true });
  assert.equal(tries.length, 1);
  assert.match(lastStatus(gladys)[1], /could not be read from Gladys yet/);
  const early = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(3 * SECOND + 1);
  assert.match((await early).error, /configuration could not be read/);
  await clock.advance(2 * SECOND);
  assert.equal(tries.length, 2);
  await clock.advance(10 * SECOND);
  assert.equal(tries.length, 3);
  await clock.advance(20 * SECOND);
  assert.equal(tries.length, 4);
  assert.deepEqual(
    tries.slice(1).map((at, i) => Math.round((at - tries[i]) / 1000)),
    [5, 10, 20],
  );
  assert.deepEqual(lastStatus(gladys), [
    true,
    'Ready. The key is checked by Deepgram at the first announcement or with the Test button.',
  ]);
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(dg.calls.length, 1);
});

test('a reconnection reads the configuration again and republishes the status', async () => {
  const { gladys, dg } = await makeApp();
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const statuses = gladys.fake.connectionStatuses.length;
  gladys.fake.config = { ...CONFIG, voice_en: 'aura-2-luna-en' };
  await gladys.disconnect();
  await gladys.connect();
  await settle();
  assert.ok(gladys.fake.connectionStatuses.length > statuses);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(dg.calls.at(-1).voice, 'aura-2-luna-en');
});

test('/data unreadable: never overwritten, read again every 10 s, one read at a time, merged', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 100]] });
  store.unreadable = true;
  const { gladys, clock, app } = await makeApp({ store });
  assert.equal(store.loads, 1);
  assert.match(lastStatus(gladys)[1], /daily counter is not saved/);
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(store.saves, 0);
  await clock.advance(10 * SECOND);
  assert.equal(store.loads, 2);
  store.unreadable = false;
  store.hang = true;
  await clock.advance(10 * SECOND);
  assert.equal(store.loads, 3);
  await clock.advance(30 * SECOND);
  assert.equal(store.loads, 3);
  assert.equal(app.storeReady, false);
  app.loadStore();
  assert.equal(store.loads, 3);
  store.hang = false;
  app.loading = null; // the hung read is abandoned (test only)
  await app.loadStore();
  assert.equal(app.used(), 105);
  assert.equal(total(store.data.usage), 105);
});

test('a slow /data delays the first synthesis 2 s at most; a failing save blocks nothing', async () => {
  const store = createMemoryStore();
  store.hang = true;
  const { gladys, clock } = await makeApp({ store });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(2 * SECOND + 1);
  assert.equal((await pending).success, true);

  const failing = createMemoryStore();
  failing.failSave = true;
  const second = await makeApp({ store: failing });
  assert.match(lastStatus(second.gladys)[1], /daily counter is not saved/);
  assert.equal((await second.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.ok(second.logger.lines.some((l) => l.includes('/data not saved')));
});

test('/data failing never blocks a synthesis; the limit holds in memory; the status says it', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore();
  store.failSave = true;
  const { gladys, dg, app } = await makeApp({ store, clock, config: LIMITED });
  assert.equal((await gladys.fake.ttsSynthesize('x'.repeat(600), 'en')).success, true);
  assert.match(
    lastStatus(gladys)[1],
    /daily counter is not saved.*only a reserve budget of 1000 characters/,
  );
  const over = await gladys.fake.ttsSynthesize('y'.repeat(600), 'en');
  assert.match(over.error, /daily limit/);
  assert.equal(dg.calls.length, 1);
  assert.equal(app.used(), 600);
  store.failSave = false;
  await gladys.fake.ttsSynthesize('z'.repeat(10), 'en');
  assert.equal(lastStatus(gladys)[0], true);
  assert.doesNotMatch(lastStatus(gladys)[1], /not saved/);
  // A write that hangs: the request leaves after 1 s, the status says it.
  const save = store.save;
  store.save = () => new Promise(() => {});
  const pending = gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  await settle();
  await clock.advance(SECOND + 1);
  assert.equal((await pending).success, true);
  assert.match(lastStatus(gladys)[1], /daily counter is not saved/);
  store.save = save;
});

test('the count reaches /data before the request leaves (1 s at most for a stuck volume)', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore();
  const save = store.save;
  let delay = 500;
  store.save = (next) =>
    new Promise((resolve) => clock.timers.setTimeout(() => resolve(save(next)), delay));
  const { gladys, dg } = await makeApp({ store, clock });
  const first = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  assert.equal(dg.calls.length, 0, 'waits for the write');
  await clock.advance(500);
  assert.equal(dg.calls.length, 1);
  assert.equal(total(store.data.usage), 5);
  assert.equal((await first).success, true);
  delay = 3_600_000;
  const second = gladys.fake.ttsSynthesize('Hello again', 'en');
  await settle();
  await clock.advance(999);
  assert.equal(dg.calls.length, 1);
  await clock.advance(2);
  assert.equal(dg.calls.length, 2);
  assert.equal((await second).success, true);
});

test('stop while the count is being written: nothing sent, no client made, not counted', async () => {
  const store = createMemoryStore();
  const { gladys, dg, app, clock } = await makeApp({ store });
  store.save = () => new Promise(() => {});
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  await app.stop();
  await clock.advance(SECOND + 1);
  const ack = await pending;
  assert.equal(ack.success, false);
  assert.equal(dg.calls.length, 0);
  assert.equal(dg.clients.length, 0);
  assert.equal(app.used(), 0);
});

test('one status per change; secrets never in logs, statuses, /data or errors', async () => {
  const store = createMemoryStore();
  const dg = fakeSpeech(status(400));
  const { gladys, logger } = await makeApp({ store, dg });
  const started = gladys.fake.connectionStatuses.length;
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /Deepgram refused the request \(HTTP 400\)\./);
  await gladys.fake.ttsSynthesize('Hello 2', 'en');
  dg.answer = refused;
  await gladys.fake.ttsSynthesize('Hello 3', 'en');
  dg.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: KEY_2 });
  await gladys.fake.ttsSynthesize('Hello 4', 'en');
  const statuses = gladys.fake.connectionStatuses.slice(started).map((s) => JSON.stringify(s));
  for (let i = 1; i < statuses.length; i += 1) assert.notEqual(statuses[i], statuses[i - 1]);
  const everything = [...logger.lines, ...statuses, JSON.stringify(store.data), ack.error].join(
    '\n',
  );
  for (const secret of [KEY, KEY_2, 'Hello']) {
    assert.ok(!everything.includes(secret), `${secret} leaked`);
  }
});

test('the Test button: a short sentence in the chosen voice, never cached', async () => {
  const { gladys, dg } = await makeApp();
  const ack = await gladys.fake.action('test_voice', { language: 'de' });
  assert.equal(ack.success, true);
  assert.equal(dg.calls[0].voice, VOICE_DE);
  assert.equal(dg.calls[0].text, 'Hallo, hier spricht Deepgram für Gladys.');
  assert.match(
    ack.data.message.fr,
    new RegExp(`voix ${VOICE_DE}, \\d+ caractères comptés, 1 Ko de MP3`),
  );
  await gladys.fake.action('test_voice', { language: 'fr' });
  assert.equal(dg.calls[1].voice, VOICE_FR);
  assert.equal(dg.calls[1].text, 'Bonjour, ici Deepgram qui parle pour Gladys.');
  await gladys.fake.action('test_voice', { language: 'fr' });
  assert.equal(dg.calls.length, 3);
});

test('the Test button respects the daily limit: refused, nothing sent', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 990]] });
  const { gladys, dg } = await makeApp({ store, config: LIMITED });
  const ack = await gladys.fake.action('test_voice', {});
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack), /daily limit of 1000 characters is reached/);
  assert.equal(dg.calls.length, 0);
});

test('stop: waiters rejected, requests aborted, no timer left', async () => {
  const dg = fakeSpeech(hangUntilAbort);
  const store = createMemoryStore();
  store.unreadable = true;
  const { gladys, app, clock } = await makeApp({ dg, store });
  const acks = [0, 1, 2].map((i) => gladys.fake.ttsSynthesize(`T${i}`, 'en'));
  await settle();
  await app.stop();
  const results = await Promise.all(acks);
  assert.ok(results.every((r) => r.success === false));
  assert.ok(dg.calls.every((c) => c.signal.aborted));
  assert.equal(clock.pending, 0);
  const loads = store.loads;
  await clock.advance(HOUR);
  assert.equal(store.loads, loads);
});

test('a pause in a slow /data still holds the first synthesis (read awaited 2 s at most)', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore({ pause: { until: START + 5 * MINUTE, step: MINUTE } });
  const load = store.load;
  store.load = () =>
    new Promise((resolve) => clock.timers.setTimeout(() => resolve(load()), SECOND));
  const { gladys, dg } = await makeApp({ store, clock });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  await clock.advance(SECOND + 1);
  const ack = await pending;
  assert.match(ack.error, /no request before 10:05/);
  assert.equal(dg.calls.length, 0);
});

test('one client per key: a change of key makes a new one, a change of voice does not', async () => {
  const { app, dg } = await makeApp();
  const base = { ok: true, voices: { en: VOICE_EN }, key: KEY };
  const a = app.clientFor(base);
  assert.equal(app.clientFor({ ...base, voices: { en: 'aura-2-luna-en' } }), a);
  const b = app.clientFor({ ...base, key: KEY_2 });
  assert.notEqual(b, a);
  assert.equal(b.options.key, KEY_2);
  assert.equal(dg.destroyed, 1);
});

test('identical requests at the same time share one Deepgram request (a scene on 5 speakers)', async () => {
  const releases = [];
  const dg = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys, app } = await makeApp({ dg });
  const text = 'The door is open now';
  const acks = [0, 1, 2, 3, 4].map(() => gladys.fake.ttsSynthesize(text, 'en'));
  await settle();
  assert.equal(dg.calls.length, 1);
  releases[0]();
  const results = await Promise.all(acks);
  assert.ok(results.every((r) => r.success && r.data.audio === AUDIO));
  assert.equal(app.used(), 20);
  assert.equal(app.shared.size, 0);
  dg.answer = status(400);
  const failed = await Promise.all([1, 2, 3].map(() => gladys.fake.ttsSynthesize('Other', 'en')));
  assert.ok(failed.every((r) => r.success === false && /refused the request/.test(r.error)));
  assert.equal(dg.calls.length, 2);
  assert.equal(app.shared.size, 0);
});

test('five different texts on slow answers: all five answered', async () => {
  const dg = fakeSpeech(
    (call) =>
      new Promise((resolve) => setTimeout(() => resolve({ audio: MP3 }), 20 + call.text.length)),
  );
  const { gladys } = await makeApp({ dg });
  const results = await Promise.all(
    [0, 1, 2, 3, 4].map((i) => gladys.fake.ttsSynthesize(`Speaker ${i}`, 'en')),
  );
  assert.ok(results.every((r) => r.success));
  assert.equal(dg.calls.length, 5);
});

for (const variant of ['throttled', 'refused', 'limit', 'no_credit']) {
  test(`the guard is checked again after the queue: ${variant}`, async () => {
    const releases = [];
    const dg = fakeSpeech(
      () =>
        new Promise((resolve, reject) =>
          releases.push((err) => (err ? reject(err) : resolve({ audio: MP3 }))),
        ),
    );
    const config = { ...CONFIG, daily_char_limit: 10_000 };
    const { gladys } = await makeApp({ dg, config });
    const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(400), 'en'));
    const waiting = [2, 3, 4].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(300), 'en'));
    await settle();
    assert.equal(dg.calls.length, 2);
    if (variant === 'throttled') {
      releases[0](new SpeechError('throttled', { status: 429, code: 'HTTP 429' }));
    } else if (variant === 'no_credit') {
      releases[0](new SpeechError('no_credit', { status: 402, code: 'HTTP 402' }));
    } else if (variant === 'refused') {
      releases[0](new SpeechError('refused', { status: 401, code: 'HTTP 401' }));
    } else {
      await gladys.fake.configUpdated({ ...CONFIG, daily_char_limit: 1000 });
      releases[0]();
    }
    await settle();
    releases[1]?.();
    await Promise.all(running);
    const results = await Promise.all(waiting);
    const expected = {
      throttled: /no request before/,
      no_credit: /not enough credit/,
      refused: /Deepgram refused this API key/,
      limit: /daily limit of 1000 characters is reached/,
    }[variant];
    for (const r of results) assert.match(r.error, expected);
    assert.equal(dg.calls.length, 2, 'none of the waiting requests left');
  });
}

test('a request past the limit is refused before the queue, without taking a place in it', async () => {
  const releases = [];
  const dg = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys, app } = await makeApp({ dg, config: LIMITED });
  const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(100), 'en'));
  await settle();
  const over = gladys.fake.ttsSynthesize('z'.repeat(900), 'en');
  await settle();
  assert.equal(app.waiting.length, 0, 'never queued');
  assert.match((await over).error, /daily limit of 1000 characters is reached/);
  releases.forEach((r) => r());
  await Promise.all(running);
  assert.equal(dg.calls.length, 2);
});

test('a voice changed while a request waits in the queue: sent and cached with the new one', async () => {
  const releases = [];
  const dg = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys } = await makeApp({ dg });
  const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(10), 'en'));
  const waiting = gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  await settle();
  await gladys.fake.configUpdated({ ...CONFIG, voice_en: 'aura-2-luna-en' });
  releases[0]();
  await settle();
  assert.equal(dg.calls.length, 3);
  assert.equal(dg.calls[2].voice, 'aura-2-luna-en');
  releases[1]();
  releases[2]();
  await Promise.all([...running, waiting]);
  await gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  assert.equal(dg.calls.length, 3);
});

test('a cut connection stays counted (maybe billed), never sent again', async () => {
  const dg = fakeSpeech(() => {
    throw new SpeechError('network', { code: 'ECONNRESET', sent: true });
  });
  const { gladys, app, clock } = await makeApp({ dg });
  const cut = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(cut.error, /connection was cut/);
  assert.equal(app.used(), 5);
  await clock.advance(HOUR);
  assert.equal(dg.calls.length, 1);
});

test('every status but 413 stays counted (maybe billed), never sent again', async () => {
  // 400, 401, 402, 403 and 415 are refusals by their nature, but the
  // text-to-speech documentation does not say "not processed": counted.
  for (const code of [400, 401, 402, 403, 415, 422, 429, 503, 404, 302]) {
    const { gladys, app, clock, dg } = await makeApp({ dg: fakeSpeech(status(code)) });
    assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, false);
    assert.equal(app.used(), 5, String(code));
    await clock.advance(6 * HOUR + MINUTE);
    assert.equal(dg.calls.length, 1, String(code));
  }
  const { gladys, app } = await makeApp({ dg: fakeSpeech(status(413)) });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, false);
  assert.equal(app.used(), 0, '413: "the audio file won\'t be created"');
});

const LONG = 'x'.repeat(450);

test('/data never read or never written: only the reserve budget (1,000 characters), the status says so', async () => {
  // Never read: unreadable after a limit was reached.
  const store = createMemoryStore({ usage: [[START - HOUR, 20_000]] });
  store.unreadable = true;
  const { gladys, dg } = await makeApp({ store });
  assert.match(lastStatus(gladys)[1], /only a reserve budget of 1000 characters/);
  assert.equal((await gladys.fake.ttsSynthesize(`a${LONG}`, 'en')).success, true);
  assert.equal((await gladys.fake.ttsSynthesize(`b${LONG}`, 'en')).success, true);
  const refusedAck = await gladys.fake.ttsSynthesize(`c${LONG}`, 'en');
  assert.equal(refusedAck.success, false);
  assert.match(JSON.stringify(refusedAck), /reserve budget of 1000 characters/);
  assert.equal(dg.calls.length, 2);

  // Written nowhere: every send counted in memory, the reserve budget applies.
  const ro = createMemoryStore();
  ro.failSave = true;
  const second = await makeApp({ store: ro });
  assert.equal((await second.gladys.fake.ttsSynthesize(`a${LONG}`, 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize(`b${LONG}`, 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize(`c${LONG}`, 'en')).success, false);
  assert.equal(second.dg.calls.length, 2);
  // The volume comes back: the next try writes again and lifts the reserve budget.
  ro.failSave = false;
  await second.gladys.fake.ttsSynthesize(`d${LONG}`, 'en');
  assert.equal(second.app.persisted, true);
  assert.equal((await second.gladys.fake.ttsSynthesize(`e${LONG}`, 'en')).success, true);

  // A /data really empty (first start) keeps the normal limit.
  const empty = await makeApp({ store: createMemoryStore() });
  for (const c of 'abcde') {
    assert.equal((await empty.gladys.fake.ttsSynthesize(`${c}${LONG}`, 'en')).success, true);
  }
  // A limit below the reserve budget stays the limit.
  const low = await makeApp({ store, config: { ...CONFIG, daily_char_limit: 200 } });
  assert.equal((await low.gladys.fake.ttsSynthesize(`a${LONG}`, 'en')).success, false);
});

test('limit reached, /data file made unreadable (chmod 000), restart: refused past the reserve budget', async (t) => {
  // root reads a file whatever its mode: the check means nothing there.
  if (process.getuid?.() === 0) {
    t.skip('running as root: chmod 000 does not stop root from reading');
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'deepgram-aura-fallback-'));
  t.after(async () => {
    await chmod(join(dir, 'deepgram-aura.json'), 0o600).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const config = { ...CONFIG, daily_char_limit: 1400 };
  const first = await makeApp({ store: new FileStore({ dir }), config });
  for (const c of 'abc') {
    assert.equal((await first.gladys.fake.ttsSynthesize(`${c}${LONG}`, 'en')).success, true);
  }
  assert.equal((await first.gladys.fake.ttsSynthesize(`d${LONG}`, 'en')).success, false);
  await first.app.stop();
  await chmod(join(dir, 'deepgram-aura.json'), 0o000);
  const second = await makeApp({ store: new FileStore({ dir }), config });
  assert.equal((await second.gladys.fake.ttsSynthesize(`e${LONG}`, 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize(`f${LONG}`, 'en')).success, true);
  const ack = await second.gladys.fake.ttsSynthesize(`g${LONG}`, 'en');
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack), /reserve budget/);
  assert.equal(second.dg.calls.length, 2);
});

test('the voice of the language is part of the cache key', async () => {
  const { gladys, dg } = await makeApp({ config: { api_key: KEY } });
  await gladys.fake.ttsSynthesize('Hello', 'fr');
  await gladys.fake.ttsSynthesize('Hello', 'en');
  await gladys.fake.ttsSynthesize('Hello', 'fr');
  assert.deepEqual(
    dg.calls.map((c) => c.model),
    ['aura-2-agathe-fr', 'aura-2-thalia-en'],
  );
});

test('a refund goes back to the bucket of its own request only', async () => {
  const clock = testClock({ start: START });
  let n = 0;
  const dg = fakeSpeech(async () => {
    n += 1;
    if (n === 1) {
      await new Promise((resolve) => clock.timers.setTimeout(resolve, 20 * SECOND));
      throw classifyStatus(413);
    }
    return { audio: MP3 };
  });
  const { gladys, app } = await makeApp({ dg, clock });
  const first = gladys.fake.ttsSynthesize('Hello', 'en'); // 5 counted, refused 20 s later
  await settle();
  await clock.advance(15 * SECOND);
  assert.equal((await gladys.fake.ttsSynthesize('Other', 'en')).success, true); // 5 more
  assert.equal(app.used(), 10);
  await clock.advance(5 * SECOND);
  assert.equal((await first).success, false);
  assert.equal(app.used(), 5);
});

test('dg-char-count out of proportion with the text: ignored, the reservation kept, a warning without the text', async () => {
  let chars;
  const { gladys, app, logger } = await makeApp({ dg: fakeSpeech(() => ({ audio: MP3, chars })) });
  // 24 characters, 26 UTF-8 bytes reserved.
  const texts = [
    'Lumière allumée au salon',
    'Lumière allumée au palon',
    'Lumière allumée au balon',
  ];
  assert.equal(charsOf(texts[0]), 24);
  assert.equal(reserveOf(texts[0]), 26);
  let expected = 0;
  for (const [i, header] of [0, 2, 1_000_000].entries()) {
    chars = header;
    assert.equal((await gladys.fake.ttsSynthesize(texts[i], 'fr')).success, true);
    expected += 26;
    assert.equal(app.used(), expected, `header ${header}`);
  }
  const warnings = logger.lines.filter((l) => l.includes('out of proportion'));
  assert.equal(warnings.length, 3);
  assert.ok(
    warnings.every((l) => l.startsWith('warn ') && !l.includes('Lumière') && !l.includes('salon')),
  );
  // At the floor (24, the code points) and up to twice the reservation: believed.
  chars = 24;
  await gladys.fake.ttsSynthesize('Lumière allumée au talon', 'fr');
  assert.equal(app.used(), expected + 24);
  chars = 52;
  await gladys.fake.ttsSynthesize('Lumière allumée au valon', 'fr');
  assert.equal(app.used(), expected + 24 + 52);
  assert.equal(logger.lines.filter((l) => l.includes('out of proportion')).length, 3);
});
