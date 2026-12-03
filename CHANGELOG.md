# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

### Added

- First version: Deepgram Aura-2 as the text-to-speech provider of Gladys
  (type `tts`, Gladys 5.3.0+), with the API key of the user's own Deepgram
  project (official REST API `POST /v1/speak`, MP3).
- One Aura-2 voice per language (French, English, German), chosen in the list
  of that language's voices.
- Cost guards: each text cut to a character bound (1,000 by default), daily
  limit in characters kept in `/data` (10,000 by default, UTC day; reserved as
  UTF-8 bytes, then set to Deepgram's `dg-char-count`), a reserve budget of
  1,000 characters while `/data` is unread or cannot be written, clips
  replayed from memory for the same text and voice, identical requests at the
  same moment sharing one request, no retry, at most 2 requests at once; only
  the statuses Deepgram documents as not processed give characters back.
- A key refused (HTTP 401) never sent again until it changes or the Test
  button succeeds; a pause after a throttling, a server error or no credit
  left (HTTP 402; 60 s doubled up to 1 h, `Retry-After` up to 6 h), kept
  across a restart.
- "Test the voice" button.

[Unreleased]: https://github.com/LM1LC3N7/gladys-deepgram-aura/commits/main
