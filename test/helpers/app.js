// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted Deepgram (no network) and
// the virtual clock: nothing fires by itself, `clock.advance(ms)` moves the
// time and runs the timers due on the way.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DeepgramAuraApp } from '../../src/app.js';
import { SpeechError } from '../../src/deepgram.js';
import { createMemoryStore } from '../../src/store.js';
import { settle, testClock } from './clock.js';

export const SELECTOR = 'deepgram-aura';
// Made-up keys, built at run time (never a literal in the shape of a real
// Deepgram key, which secret scanners would flag).
export const KEY = ['test', 'key', 'not', 'real', '0123456789'].join('-');
export const KEY_2 = ['other', 'TESTKEY', 'notReal', 'Abcdef'].join('_');
export const VOICE_FR = 'aura-2-hector-fr';
export const VOICE_EN = 'aura-2-zeus-en';
export const VOICE_DE = 'aura-2-viktoria-de';
export const CONFIG = { api_key: KEY, voice_fr: VOICE_FR, voice_en: VOICE_EN, voice_de: VOICE_DE };
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
// 2026-11-11 10:00 UTC.
export const START = Date.UTC(2026, 10, 11, 10, 0, 0);

export const MP3 = Buffer.from('ID3fake-mp3-bytes');

export function memoryLogger() {
  const lines = [];
  const log = (level) => (msg) => lines.push(`${level} ${msg}`);
  return { lines, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
}

/**
 * A scripted Deepgram factory: `answer(call)` -> `{ audio, chars }` or a
 * promise of it, or throws (a SpeechError). `calls` records every request
 * (text, model, signal, client options).
 */
export function fakeSpeech(answer = () => ({ audio: MP3 })) {
  const dg = { answer, calls: [], clients: [], destroyed: 0 };
  dg.create = (options) => {
    const client = {
      options,
      synthesize: async (request) => {
        // `voice` repeats `model`: the Deepgram model name is the voice.
        const call = { ...request, voice: request.model, options };
        dg.calls.push(call);
        return dg.answer(call);
      },
      destroy: () => {
        dg.destroyed += 1;
      },
    };
    dg.clients.push(client);
    return client;
  };
  return dg;
}

/** A promise that never settles unless the signal aborts it. */
export function hangUntilAbort(call) {
  return new Promise((_, reject) => {
    call.signal.addEventListener('abort', () =>
      reject(new SpeechError('timeout', { code: 'timeout' })),
    );
  });
}

export async function makeApp({
  config = CONFIG,
  store = createMemoryStore(),
  dg = fakeSpeech(),
  clock = testClock({ start: START }),
  gladys = createFakeGladys({ selector: SELECTOR, config }),
  connect = true,
} = {}) {
  const logger = memoryLogger();
  const app = new DeepgramAuraApp({
    gladys,
    store,
    createSpeech: dg.create,
    logger,
    now: clock.monotonic,
    wallNow: clock.now,
    timers: clock.timers,
    userAgent: 'gladys-deepgram-aura/test',
  });
  if (connect) {
    await app.start();
    await settle();
  }
  return { app, gladys, store, dg, clock, logger };
}

/** The last connection status: [connected, english message]. */
export function lastStatus(gladys) {
  const s = gladys.fake.connectionStatus;
  return s ? [s.connected, s.message?.en ?? ''] : undefined;
}

export { settle };
