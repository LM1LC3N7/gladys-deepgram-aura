# Third-party notices

## Gladys integration SDK

`@gladysassistant/integration-sdk` (Apache-2.0) is installed from npm and
shipped in the Docker image under `node_modules/` with its own license file.

## Deepgram

"Deepgram" and "Aura" are the names of the service this integration talks to,
used only to name it. No Deepgram code is used (none of its SDKs): the
integration calls the public Deepgram REST API
(`developers.deepgram.com/reference/text-to-speech/speak-request`) with Node's
built-in `fetch`. The voice names, limits and prices of `src/constants.js`
follow the public Deepgram documentation and price page.

Deepgram and its logo are trademarks of Deepgram, Inc.. This integration is unofficial and is not affiliated with, endorsed or sponsored by Deepgram, Inc..
