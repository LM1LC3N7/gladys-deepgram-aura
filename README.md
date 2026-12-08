# Deepgram Aura for Gladys Assistant

Unofficial [Gladys Assistant](https://gladysassistant.com) integration, not
affiliated with Deepgram: a **text-to-speech provider** (manifest type `tts`)
that speaks the Gladys announcements with the **Deepgram Aura-2** voices,
billed per character of text to the credit of your own Deepgram project.

- One Aura-2 voice per language (French, English, German), only among the
  voices of that language;
- cost guards: each text cut to a character bound, a daily limit in
  characters over any 24 hours, kept in `/data` (10,000 by default; reserved as UTF-8 bytes, set
  to Deepgram's `dg-char-count`), a reserve budget while `/data` fails, the
  same sentence replayed from memory, no retry that could be billed twice;
- the official REST API (`POST /v1/speak`, `Token` key, JSON in, MP3 out)
  through Node's own `fetch`: no dependency beyond the Gladys SDK.

Needs Gladys 5.3.0 or later. Never tested with a real Deepgram account yet.

Documentation: [English](docs/en.md) · [Français](docs/fr.md).

## Development

```bash
npm install
npm test            # node --test
npm run lint
npm run format:check
npm run mutants     # mutation check of the guards (scripts/mutants.json), with memcap
npm run cover       # regenerates cover.png
```

Rules for contributors and coding assistants: [CLAUDE.md](CLAUDE.md).
Open points and decisions: [TODO.md](TODO.md).

## Credits and license

Apache-2.0 ([LICENSE](LICENSE)). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Deepgram and its logo are trademarks of Deepgram, Inc.. This integration is unofficial and is not affiliated with, endorsed or sponsored by Deepgram, Inc..
