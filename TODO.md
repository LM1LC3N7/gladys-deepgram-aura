# TODO

## Before announcing

- [ ] Test on a real Gladys 5.3+ with a real Deepgram project (trial credit):
      the Test button, a "Play a notification" scene action on a Sonos or Cast
      speaker, a wrong key, a key with the "Member" role, a project out of credit.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store
      (after the first release: the store validator needs the GHCR image).
- [ ] Store fields left out of the manifest on purpose (Louis' rule):
      keywords `Deepgram`, `Aura`, `TTS`, `text-to-speech`, `synthèse vocale`;
      no `countries` (worldwide).

## To confirm on a real account (built without one)

- [ ] What `dg-char-count` counts for an accented or non-Latin text (code
      points, UTF-16 units or bytes): the reservation is the UTF-8 size, never
      below any of them, then set to the header.
- [ ] Whether a 401 with `INSUFFICIENT_PERMISSIONS` (a key whose role cannot
      use text to speech) really happens on `/v1/speak`: taken as a refused key
      (fix it by a key with the right role).
- [ ] The 402 on text to speech (documented under speech to text only): it pauses
      and stays counted.
- [ ] Whether Deepgram bills a 400, 401, 403 or 415 on `/v1/speak`: refusals by
      their nature, but the text-to-speech documentation does not say "not
      processed", so they stay counted until known (only 413 is given back).
- [ ] The `content-type` of the clip (`audio/mpeg` in the example; other MP3
      names, `application/octet-stream` or none accepted, then the first bytes
      must be an ID3 tag or an MPEG frame sync).
- [ ] Whether Deepgram bills a 422 ("the model failed to process"): kept
      counted until known.

## Later

- The `speed` query parameter (0.7 to 1.5), "not yet supported in all
  languages" per Deepgram: left out of v1.
- Aura-1 voices (English only, 0.015 USD per 1,000 characters) and Flux TTS.
- Spanish, Dutch, Italian and Japanese voices, if Gladys starts sending those
  languages.
- The EU endpoint (`api.eu.deepgram.com`) as an option.
- Cache of the clips in `/data` (today in memory only, lost at a restart).

## Decisions

- **0.1.0 set by hand** in package.json, package-lock.json and the manifest
  (`docker_image` `ghcr.io/lm1lc3n7/gladys-deepgram-aura:0.1.0`); the Release
  workflow takes over afterwards. No version is written in `src/` or in the
  tests (the User-Agent reads package.json).
- **`gladys_version: ">=5.3.0"`**: the `tts` type arrived with Gladys 5.3.0.
- **Built on gladys-fish-audio** (same guards, same structure): `/data`,
  queue, pause, refusal, cache, status, reserve budget.
- **REST API through Node's `fetch`**, not the Deepgram SDKs: no dependency
  beyond the Gladys SDK. Only documented parameters are sent: `model` and
  `encoding=mp3` in the query, `{ "text" }` in the body, `Authorization:
Token <key>`. Never `callback` (the clip would go elsewhere), never
  `mip_opt_out` (Deepgram says it changes the price), never `tag`.
- **`redirect: 'manual'`**: fetch would carry the Authorization header to a
  redirect target; a 3xx is a bad answer.
- **No retry anywhere**: a retried synthesis may be billed twice and the
  answer must fit the 30 s of Gladys (25 s budget).
- **Voices**: one select per language listing only the Aura-2 voices of that
  language (from "Voices and languages", December 2026: 2 fr, 41 en, 7 de),
  defaults the featured ones (Agathe, Thalia, Julius). A voice of another
  language, or a value outside the list, is refused by the configuration
  check: nothing is sent.
- **Counting characters (lesson of wave 2: never below what is billed)**:
  Deepgram bills per character and does not say how it counts them; the
  reservation is the UTF-8 size of the text (never fewer than its code points
  or UTF-16 units), then, on a 200, set to `dg-char-count` (fewer given back
  to the bucket of the request, more added now); without that header the
  reservation stays. A header out of proportion with the text (below its code
  points, or above both twice the reservation and 2,000) is ignored: the
  reservation stays, a warning is logged without the text. Texts are cut on code points (`max_text_chars`, 100 to 2,000).
- **Daily limit, not monthly**: 10,000 characters by default (about 0.30 USD
  a day), over any 24 hours (sliding window, one bucket per minute, as in
  gladys-cartesia), counted before the request leaves. The window runs on the
  monotonic clock; `/data` keeps `[wall time, characters]` per bucket, and a
  time ahead of the clock is counted from now (never dropped early). No reset
  at midnight UTC, so never twice the limit around it.
- **Refunded only when certainly not billed** (lesson of wave 2, strict
  rule): a connection never opened, or HTTP 413, the one status the Deepgram
  text-to-speech documentation describes as not processed ("the audio file
  won't be created"). 400, 401, 402, 403, 415 (refusals by their nature, but
  not documented as not processed for `/v1/speak`), 422, 429, 5xx, 404 and
  every undocumented status are "may have left": counted, never sent again;
  402, 429 and 5xx still pause, `Retry-After` honoured.
- **Reserve budget**: while /data was never read or cannot be written, the
  smaller of the daily limit and 1,000 characters over the same 24 hours (`FALLBACK_DAILY_CHARS`,
  about 0.03 USD, i.e. two announcements of up to ~500 characters).
- **Only a 401 is a refusal**. A 402 (no credit) pauses like a 429 or a 5xx
  and says "add credit"; a 403 (no access to the model) is "denied", never a
  refusal, no pause.
- **Refused key**: two 8-bit HMAC-SHA-256 prints (labels `a` and `b`) under a
  random salt in `/data`; the full hash in memory only, so a new key is always
  tried in the same process; after a restart another key collides only if
  both prints coincide (1/65,536), and the Test button clears it.
- **The body of an error answer is never read nor shown**: it could quote the
  text; the status code says enough.
- **No call at start-up or on a schedule**: the key is checked by the first
  announcement or the Test button. The status says "Ready", not "Connected".
- **Cache**: 50 clips, 20 MB of base64, 7 days, in memory only, keyed by
  voice and text; identical requests at the same moment share one request.
- **Concurrency 2** (Deepgram allows 15 per project, shared with the user's
  other uses).
- **No categories beyond `assistants`** (the spec of the `tts` type).
- **Tests**: a local HTTP server plays `/v1/speak` after the documentation
  (no real key; the made-up keys are built at run time, never in the shape of
  a Deepgram key).
- 2026-12-08 — Logo: permitted; https://deepgram.com/terms has no logo or trademark clause (only general IP ownership of the Services); logo = inline SVG of the header of https://deepgram.com/ (aria-label 'Deepgram home'); holder read in the terms ('Deepgram, Inc.') and the footer (©2026 Deepgram).

## Next patch

- Review r2 minors (`_lots/lot27/reviews/deepgram-aura-r2.md`): `CLAUDE.md:79` still says the cap is per UTC day (it is a rolling 24 h); a repeated 400, 403 or 415 uses the cap on each announcement without a pause (accepted, bounded by the cap).
