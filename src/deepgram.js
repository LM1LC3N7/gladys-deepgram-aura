// -----------------------------------------------------------------------------
// Deepgram Aura text to speech through its official REST API
// (POST https://api.deepgram.com/v1/speak?model=<voice>&encoding=mp3, the API
// key as `Authorization: Token <key>`, JSON `{ "text": ... }` in, MP3 out).
// One request per call, never retried (a retried synthesis may be billed twice
// and the answer has to fit the Gladys deadline); redirects never followed
// (the Authorization header would follow them); the clip read no further than
// 5 MB. Every failure becomes a SpeechError whose `kind` drives the app; its
// message never carries the key nor the body of the answer (it may quote the
// text). `unbilled` is true only for the statuses the Deepgram documentation
// describes as a request not processed.
// -----------------------------------------------------------------------------

import { ENDPOINT, MAX_AUDIO_BYTES, MAX_CHAR_COUNT } from './constants.js';

export class SpeechError extends Error {
  /**
   * @param {'refused'|'denied'|'no_credit'|'throttled'|'unavailable'|'invalid'|'timeout'|'network'|'bad_answer'|'too_large'} kind
   */
  constructor(kind, { status, code, detail, retryAfterMs, sent = true, unbilled = false } = {}) {
    super(`Deepgram: ${kind}${code ? ` (${code})` : ''}`);
    this.name = 'SpeechError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.retryAfterMs = retryAfterMs;
    // false only when the request certainly never reached Deepgram.
    this.sent = sent;
    // true only when Deepgram documents this answer as "not processed": the
    // characters are given back. Anything else may have been billed.
    this.unbilled = unbilled;
  }
}

// The connection itself failed: nothing left this machine.
const NOT_SENT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// The documentation shows `content-type: audio/mpeg`; another MP3 name, a
// generic binary one or none is accepted too, then the first bytes must be an MP3.
const AUDIO_TYPES = new Set([
  '',
  'audio/mpeg',
  'audio/mp3',
  'audio/mpeg3',
  'audio/x-mpeg',
  'audio/x-mp3',
  'application/octet-stream',
]);

/** An MP3 starts with an ID3 tag or an MPEG audio frame sync (11 bits set). */
export function looksLikeMp3(buf) {
  if (buf.length < 3) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true; // "ID3"
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

/** Seconds of a Retry-After header (numbers only), bounded by the caller. */
function retryAfterOf(headers) {
  const raw = headers?.get?.('retry-after');
  if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw.trim())) return undefined;
  return Number(raw.trim()) * 1000;
}

/**
 * The SpeechError of an HTTP status other than 200 (the body is never read).
 * Only a 413 is `unbilled`: the one status the Deepgram text-to-speech
 * documentation describes as not processed ("the audio file won't be
 * created"). Every other one (400, 401, 402, 403, 415, 422, 429, 5xx,
 * undocumented) may have been billed for all it says: it stays counted and is
 * never sent again.
 */
export function classifyStatus(status, headers, type) {
  // `redirect: 'manual'` gives an opaque redirect (type "opaqueredirect",
  // status 0): a 3xx the integration never follows, so not a status of Deepgram.
  if (type === 'opaqueredirect' || status === 0) {
    return new SpeechError('bad_answer', { status: 0, code: 'redirect' });
  }
  const code = `HTTP ${status}`;
  // 401: "Invalid credentials" or "insufficient permissions": this key cannot speak.
  if (status === 401) return new SpeechError('refused', { status, code });
  // 402: "Insufficient credits", documented for speech to text only. Not a
  // refusal of the key; pauses; stays counted.
  if (status === 402) {
    return new SpeechError('no_credit', {
      status,
      code,
      retryAfterMs: retryAfterOf(headers),
    });
  }
  // 403: "Project does not have access to the requested model": never a refusal of the key.
  if (status === 403) return new SpeechError('denied', { status, code });
  // 413 (text too long): "the audio file won't be created", given back.
  if (status === 413) {
    return new SpeechError('invalid', { status, code, detail: code, unbilled: true });
  }
  // 400 (unknown model, empty text, bad parameters), 415 (content type):
  // refusals by their nature, but not documented as "not processed": counted.
  if (status === 400 || status === 415) {
    return new SpeechError('invalid', { status, code, detail: code });
  }
  if (status === 429) {
    return new SpeechError('throttled', { status, code, retryAfterMs: retryAfterOf(headers) });
  }
  if (status >= 500) {
    return new SpeechError('unavailable', { status, code, retryAfterMs: retryAfterOf(headers) });
  }
  if (status >= 300 && status < 400) return new SpeechError('bad_answer', { status, code });
  // 422 ("the model failed to process the request"), 404, others: may have been billed.
  return new SpeechError('invalid', { status, code, detail: code });
}

/** The SpeechError of a failed fetch (no HTTP answer). */
export function classifyNetwork(err, signal) {
  if (err instanceof SpeechError) return err;
  if (signal?.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return new SpeechError('timeout', { code: 'timeout' });
  }
  const code = err?.cause?.code ?? err?.code;
  const known = typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'network';
  return new SpeechError('network', { code: known, sent: !NOT_SENT.has(code) });
}

/** Reads a fetch body to a Buffer, never past `max` bytes; `signal` aborts it. */
export async function readBounded(body, max, signal) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        reader.cancel().catch(() => {});
        throw new SpeechError('too_large', { code: 'too_large' });
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof SpeechError) throw err;
    reader.cancel().catch(() => {});
    throw classifyNetwork(err, signal);
  }
  return Buffer.concat(chunks, size);
}

/** The address of a request: the voice and MP3 only (documented parameters). */
export function buildUrl(endpoint, model) {
  const url = new URL(endpoint);
  url.searchParams.set('model', model);
  url.searchParams.set('encoding', 'mp3');
  return url.toString();
}

/** The characters Deepgram counted (`dg-char-count`), or undefined when absent or odd. */
export function charCountOf(headers) {
  const raw = headers?.get?.('dg-char-count');
  if (typeof raw !== 'string' || !/^\d{1,7}$/.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return n <= MAX_CHAR_COUNT ? n : undefined;
}

/**
 * One client per key: `synthesize` resolves `{ audio, chars }`, `chars` being
 * the `dg-char-count` header (undefined when absent: the app keeps its own count).
 * @param {{ key: string, endpoint?: string, userAgent: string, fetch?: typeof fetch }} options
 */
export function createSpeech({ key, endpoint = ENDPOINT, userAgent, fetch: fetchImpl = fetch }) {
  return {
    /** @param {{ text: string, model: string, signal: AbortSignal }} request */
    async synthesize({ text, model, signal }) {
      let res;
      try {
        res = await fetchImpl(buildUrl(endpoint, model), {
          method: 'POST',
          headers: {
            Authorization: `Token ${key}`,
            'Content-Type': 'application/json',
            'User-Agent': userAgent,
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({ text }),
          redirect: 'manual',
          signal,
        });
      } catch (err) {
        throw classifyNetwork(err, signal);
      }
      if (res.status !== 200 || res.type === 'opaqueredirect') {
        res.body?.cancel().catch(() => {});
        throw classifyStatus(res.status, res.headers, res.type);
      }
      const type = String(res.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!AUDIO_TYPES.has(type)) {
        res.body?.cancel().catch(() => {});
        throw new SpeechError('bad_answer', { code: 'content_type' });
      }
      const length = Number(res.headers.get('content-length'));
      if (Number.isFinite(length) && length > MAX_AUDIO_BYTES) {
        res.body?.cancel().catch(() => {});
        throw new SpeechError('too_large', { code: 'too_large' });
      }
      const audio = await readBounded(res.body, MAX_AUDIO_BYTES, signal);
      if (audio.length === 0) throw new SpeechError('bad_answer', { code: 'empty' });
      if (!looksLikeMp3(audio)) throw new SpeechError('bad_answer', { code: 'not_mp3' });
      return { audio, chars: charCountOf(res.headers) };
    },
    destroy() {},
  };
}
