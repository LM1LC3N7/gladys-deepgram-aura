// -----------------------------------------------------------------------------
// Configuration: the values of the `config_schema`, checked. `readConfig`
// never throws: it returns `{ ok: true, ... }` or `{ ok: false, reason }`, the
// reason being an i18n key (an invalid value is never shown back).
// -----------------------------------------------------------------------------

import {
  DEFAULT_DAILY_LIMIT,
  DEFAULT_MAX_TEXT_CHARS,
  DEFAULT_VOICES,
  LANGUAGES,
  MAX_DAILY_LIMIT,
  MAX_MAX_TEXT_CHARS,
  MIN_DAILY_LIMIT,
  MIN_MAX_TEXT_CHARS,
  VOICES,
} from './constants.js';

export const DEFAULTS = {
  default_language: 'en',
  daily_char_limit: DEFAULT_DAILY_LIMIT,
  max_text_chars: DEFAULT_MAX_TEXT_CHARS,
};

// A Deepgram API key: letters, digits, `-` and `_`; no space, no control
// character (it goes in a header). Deepgram's own keys are 40 hexadecimal
// characters; a wider shape is accepted, Deepgram decides.
const KEY = /^[A-Za-z0-9_-]{16,256}$/;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const pick = (value, allowed, fallback) => {
  // A choice that is not a string (a number, an array) is not a choice: refused.
  if (value !== undefined && value !== null && typeof value !== 'string') return { bad: true };
  const v = text(value);
  if (v === '') return { value: fallback };
  return allowed.includes(v) ? { value: v } : { bad: true };
};

/** A whole number between min and max, or the fallback when empty; undefined when invalid. */
function intOf(raw, min, max, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  // Strict: '' or a decimal is not a number of characters.
  if (typeof raw === 'string' && !/^\d+$/.test(text(raw))) return undefined;
  const n = typeof raw === 'number' ? raw : Number(text(raw));
  if (!Number.isInteger(n) || n < min || n > max) return undefined;
  return n;
}

/**
 * @param {Record<string, unknown>} raw the values from Gladys
 */
export function readConfig(raw = {}) {
  const config = raw && typeof raw === 'object' ? raw : {};
  const key = text(config.api_key);
  if (!key) return { ok: false, reason: 'not_configured' };
  if (!KEY.test(key)) return { ok: false, reason: 'key_invalid' };

  const voices = {};
  for (const lang of LANGUAGES) {
    // Only a voice of that language: a French text never goes to an English voice.
    const voice = pick(
      config[`voice_${lang}`],
      VOICES[lang].map((v) => v.id),
      DEFAULT_VOICES[lang],
    );
    if (voice.bad) return { ok: false, reason: 'voice_invalid' };
    voices[lang] = voice.value;
  }
  const language = pick(config.default_language, LANGUAGES, DEFAULTS.default_language);
  if (language.bad) return { ok: false, reason: 'language_invalid' };

  const dailyLimit = intOf(
    config.daily_char_limit,
    MIN_DAILY_LIMIT,
    MAX_DAILY_LIMIT,
    DEFAULTS.daily_char_limit,
  );
  if (dailyLimit === undefined) return { ok: false, reason: 'limit_invalid' };
  const maxTextChars = intOf(
    config.max_text_chars,
    MIN_MAX_TEXT_CHARS,
    MAX_MAX_TEXT_CHARS,
    DEFAULTS.max_text_chars,
  );
  if (maxTextChars === undefined) return { ok: false, reason: 'max_text_invalid' };

  return {
    ok: true,
    key,
    voices,
    defaultLanguage: language.value,
    dailyLimit,
    maxTextChars,
  };
}

/** The Gladys language of a request ('fr', 'fr-FR', 'FR' -> 'fr'); the default otherwise. */
export function languageOf(config, language) {
  const lang = typeof language === 'string' ? language.slice(0, 2).toLowerCase() : '';
  return LANGUAGES.includes(lang) ? lang : config.defaultLanguage;
}

/** The voice (Deepgram model name) of a language. */
export function voiceOf(config, lang) {
  return config.voices[lang] ?? config.voices[config.defaultLanguage];
}
