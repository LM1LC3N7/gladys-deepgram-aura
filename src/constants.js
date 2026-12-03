// -----------------------------------------------------------------------------
// Fixed values: the Deepgram Aura-2 voices offered and the limits the
// integration holds itself to.
//
// From the Deepgram documentation (developers.deepgram.com, "Text to Speech
// REST", "Voices and languages", "Errors", "API rate limits", December 2026):
// POST https://api.deepgram.com/v1/speak?model=<voice>, `Authorization: Token
// <key>`, JSON `{ "text": ... }` in, MP3 out (`encoding=mp3`, the default),
// 2,000 characters at most per request (413 beyond), the characters counted in
// the `dg-char-count` answer header; billed per 1,000 characters of input text
// (Aura-2 pay as you go: 0.030 USD); 15 requests at once per project, 429
// beyond.
// -----------------------------------------------------------------------------

export const ENDPOINT = 'https://api.deepgram.com/v1/speak';

/**
 * The Aura-2 voices of the three Gladys languages (`aura-2-<name>-<lang>`),
 * with the gender Deepgram lists ('f' feminine, 'm' masculine). Only these
 * model names are ever sent: Aura-1 (English only) and Flux are left out.
 */
const NAMES = {
  de: [
    ['aurelia', 'f'],
    ['elara', 'f'],
    ['fabian', 'm'],
    ['julius', 'm'],
    ['kara', 'f'],
    ['lara', 'f'],
    ['viktoria', 'f'],
  ],
  en: [
    ['amalthea', 'f'],
    ['andromeda', 'f'],
    ['apollo', 'm'],
    ['arcas', 'm'],
    ['aries', 'm'],
    ['asteria', 'f'],
    ['athena', 'f'],
    ['atlas', 'm'],
    ['aurora', 'f'],
    ['callista', 'f'],
    ['cora', 'f'],
    ['cordelia', 'f'],
    ['delia', 'f'],
    ['draco', 'm'],
    ['electra', 'f'],
    ['harmonia', 'f'],
    ['helena', 'f'],
    ['hera', 'f'],
    ['hermes', 'm'],
    ['hyperion', 'm'],
    ['iris', 'f'],
    ['janus', 'f'],
    ['juno', 'f'],
    ['jupiter', 'm'],
    ['luna', 'f'],
    ['mars', 'm'],
    ['minerva', 'f'],
    ['neptune', 'm'],
    ['odysseus', 'm'],
    ['ophelia', 'f'],
    ['orion', 'm'],
    ['orpheus', 'm'],
    ['pandora', 'f'],
    ['phoebe', 'f'],
    ['pluto', 'm'],
    ['saturn', 'm'],
    ['selene', 'f'],
    ['thalia', 'f'],
    ['theia', 'f'],
    ['vesta', 'f'],
    ['zeus', 'm'],
  ],
  fr: [
    ['agathe', 'f'],
    ['hector', 'm'],
  ],
};

/** The Gladys languages, each with its own voice. */
export const LANGUAGES = ['fr', 'en', 'de'];

/** lang -> [{ id, name, gender }] */
export const VOICES = Object.fromEntries(
  LANGUAGES.map((lang) => [
    lang,
    NAMES[lang].map(([name, gender]) => ({ id: `aura-2-${name}-${lang}`, name, gender })),
  ]),
);

/** Deepgram's featured voice of each language. */
export const DEFAULT_VOICES = {
  fr: 'aura-2-agathe-fr',
  en: 'aura-2-thalia-en',
  de: 'aura-2-julius-de',
};

/** The price used in the texts: Aura-2, pay as you go, per 1,000 characters. */
export const USD_PER_1000_CHARS = 0.03;

export const ACTIONS = { TEST: 'test_voice' };

/** The SDK caps the text at 2,000 characters, Deepgram too; bounded again here. */
export const MAX_TEXT_CHARS = 2000;
export const DEFAULT_MAX_TEXT_CHARS = 1000;
export const MIN_MAX_TEXT_CHARS = 100;
export const MAX_MAX_TEXT_CHARS = 2000;

/** The clip the SDK accepts (decoded), read no further. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
/** Gladys waits 30 s for the ack: the whole answer fits in 25 s, queue included. */
export const DEADLINE_MS = 25_000;
/** Requests in flight at once (Deepgram allows 15 per project); the others wait in a bounded queue. */
export const MAX_IN_FLIGHT = 2;
export const MAX_WAITING = 8;

/** Pause after a throttling, a server error or no credit: 60 s, doubled up to 1 h; a Retry-After up to 6 h. */
export const PAUSE_MIN_MS = 60_000;
export const PAUSE_MAX_MS = 3_600_000;
export const RETRY_AFTER_MAX_MS = 6 * 3_600_000;

/** Clips kept in memory (same text, same voice: not billed twice). */
export const CACHE_MAX_ENTRIES = 50;
export const CACHE_MAX_CHARS = 20 * 1024 * 1024;
export const CACHE_TTL_MS = 7 * 24 * 3_600_000;

/** /data read again on this timer while it cannot be read; the first read waits this long. */
export const STORE_RETRY_MS = 10_000;
export const STORE_LOAD_BUDGET_MS = 2_000;
/** The count is written to /data before a request leaves, waited for this long at most. */
export const SAVE_BUDGET_MS = 1_000;
/** getConfig() retried without end: 5 s, doubled up to 60 s. */
export const CONFIG_RETRY_MIN_MS = 5_000;
export const CONFIG_RETRY_MAX_MS = 60_000;
/** A synthesis arriving before the configuration was read waits for it this long at most. */
export const CONFIG_WAIT_MS = 3_000;

/** Daily limit in billed characters: 10,000 characters cost 0.30 USD at 0.030 USD per 1,000. */
export const DEFAULT_DAILY_LIMIT = 10_000;
export const MIN_DAILY_LIMIT = 200;
export const MAX_DAILY_LIMIT = 5_000_000;
/**
 * While /data was never read (unreadable, read-only volume, not mounted) or
 * cannot be written, the count may be lost at a restart: the 24-hour budget is
 * then the smaller of the daily limit and this many characters (0.03 USD).
 */
export const FALLBACK_DAILY_CHARS = 1000;
/** The daily limit applies to any 24 hours (a sliding window), counted per minute. */
export const WINDOW_MS = 24 * 3_600_000;
export const BUCKET_MS = 60_000;
/** The `dg-char-count` header read only when it is a plain number this small. */
export const MAX_CHAR_COUNT = 1_000_000;
