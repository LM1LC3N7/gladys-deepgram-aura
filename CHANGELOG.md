# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.2] - 2026-12-08

### Changed

- Cover: the official logo of Deepgram (with its trademark notice)

## [0.1.1] - 2026-12-03

### Added

- First version: Deepgram Aura-2 as the text-to-speech provider of Gladys
  (type `tts`, Gladys 5.3.0+), with the API key of the user's own Deepgram
  project (official REST API `POST /v1/speak`, MP3).
- One Aura-2 voice per language (French, English, German), chosen in the list
  of that language's voices.
- Cost guards: each text cut to a character bound (1,000 by default), daily
  limit in characters over any 24 hours (a sliding window, never reset at
  midnight), kept in `/data` (10,000 by default; reserved as UTF-8 bytes, then
  set to Deepgram's `dg-char-count`, never below the characters of the text:
  a header out of proportion is ignored and logged), a reserve budget of
  1,000 characters in 24 hours while `/data` is unread or cannot be written,
  clips replayed from memory for the same text and voice, identical requests
  at the same moment sharing one request, no retry, at most 2 requests at
  once; only a 413 (documented as not processed) or a connection never opened
  gives characters back: 400, 401, 402, 403 and 415 stay counted.
- A key refused (HTTP 401) never sent again until it changes or the Test
  button succeeds; a pause after a throttling, a server error or no credit
  left (HTTP 402; 60 s doubled up to 1 h, `Retry-After` up to 6 h), kept
  across a restart.
- "Test the voice" button.

[Unreleased]: https://github.com/LM1LC3N7/gladys-deepgram-aura/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/LM1LC3N7/gladys-deepgram-aura/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-deepgram-aura/releases/tag/v0.1.1
