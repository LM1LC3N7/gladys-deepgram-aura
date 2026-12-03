// -----------------------------------------------------------------------------
// src/deepgram.js with Node's real fetch against a local HTTP server playing
// the Deepgram REST API (POST /v1/speak, after developers.deepgram.com): the
// request sent, the error classes (billed or not), dg-char-count, the bounds
// on the answer, no redirect followed, no retry.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  SpeechError,
  buildUrl,
  charCountOf,
  classifyNetwork,
  classifyStatus,
  createSpeech,
  looksLikeMp3,
} from '../src/deepgram.js';
import { ENDPOINT } from '../src/constants.js';
import { KEY, VOICE_FR } from './helpers/app.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** A Deepgram on 127.0.0.1: `handler(req, body, res)`; `requests` records each one. */
async function fakeDeepgram(handler) {
  const srv = { requests: [], sockets: new Set() };
  srv.server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      srv.requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, body, res);
    });
  });
  srv.server.on('connection', (s) => {
    srv.sockets.add(s);
    s.on('close', () => srv.sockets.delete(s));
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  srv.url = `http://127.0.0.1:${srv.server.address().port}/v1/speak`;
  srv.close = () => {
    for (const s of srv.sockets) s.destroy();
    return new Promise((resolve) => srv.server.close(resolve));
  };
  return srv;
}

const clientFor = (srv) =>
  createSpeech({ key: KEY, endpoint: srv.url, userAgent: `gladys-deepgram-aura/${pkg.version}` });

const request = (signal = AbortSignal.timeout(10_000)) => ({
  text: 'Bonjour',
  model: VOICE_FR,
  signal,
});

test('the endpoint is the official one', () => {
  assert.equal(ENDPOINT, 'https://api.deepgram.com/v1/speak');
  assert.equal(
    buildUrl(ENDPOINT, 'aura-2-thalia-en'),
    'https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=mp3',
  );
});

test('one POST with the Token key, the voice and mp3 in the query, JSON text and the user agent; the MP3 and dg-char-count back', async (t) => {
  const srv = await fakeDeepgram((req, body, res) => {
    res.writeHead(200, {
      'content-type': 'audio/mpeg',
      'transfer-encoding': 'chunked',
      'dg-char-count': '7',
      'dg-model-name': VOICE_FR,
      'dg-request-id': 'bf6fc5c7-8f84-479f-b70a-602cf5bf18f3',
    });
    res.end(Buffer.from('ID3-audio'));
  });
  t.after(() => srv.close());
  const out = await clientFor(srv).synthesize(request());
  assert.equal(out.audio.toString(), 'ID3-audio');
  assert.equal(out.chars, 7);
  assert.deepEqual(Object.keys(out).sort(), ['audio', 'chars']);
  const [req] = srv.requests;
  assert.equal(req.method, 'POST');
  assert.equal(req.url, `/v1/speak?model=${VOICE_FR}&encoding=mp3`);
  // Only the text: no callback, no mip_opt_out (it changes the price), no tag.
  assert.deepEqual(JSON.parse(req.body), { text: 'Bonjour' });
  assert.equal(req.headers.authorization, `Token ${KEY}`);
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(req.headers.accept, 'audio/mpeg');
  assert.equal(req.headers['user-agent'], `gladys-deepgram-aura/${pkg.version}`);
});

test('dg-char-count: a plain number only, else unknown', () => {
  const h = (v) => new Headers(v === undefined ? {} : { 'dg-char-count': v });
  assert.equal(charCountOf(h('32')), 32);
  assert.equal(charCountOf(h(' 0 ')), 0);
  for (const bad of [undefined, '', '-1', '1.5', '1e3', 'abc', '12345678', '9999999']) {
    assert.equal(charCountOf(h(bad)), undefined, String(bad));
  }
});

test('looksLikeMp3: an ID3 tag or a frame sync', () => {
  assert.ok(looksLikeMp3(Buffer.from('ID3x')));
  assert.ok(looksLikeMp3(Buffer.from([0xff, 0xfb, 0x90, 0x00])));
  assert.ok(!looksLikeMp3(Buffer.from('{"a":1}')));
  assert.ok(!looksLikeMp3(Buffer.from([0xff])));
  assert.ok(!looksLikeMp3(Buffer.from([0xff, 0x1f, 0x00])));
});

test('the HTTP statuses, classified; only a 413 is unbilled (strict rule); the body never read', async (t) => {
  const answers = [
    [401, 'refused', false],
    [402, 'no_credit', false],
    [403, 'denied', false],
    [400, 'invalid', false],
    [413, 'invalid', true],
    [415, 'invalid', false],
    [422, 'invalid', false],
    [429, 'throttled', false],
    [500, 'unavailable', false],
    [502, 'unavailable', false],
    [503, 'unavailable', false],
    [404, 'invalid', false],
    [408, 'invalid', false],
    [499, 'invalid', false],
  ];
  let i = 0;
  const srv = await fakeDeepgram((req, body, res) => {
    const [status] = answers[i];
    res.writeHead(status, {
      'content-type': 'application/json',
      ...(status === 429 ? { 'retry-after': '120' } : {}),
      ...(status === 503 ? { 'retry-after': 'soon' } : {}),
    });
    // Deepgram may quote the request: never shown.
    res.end(`{"err_msg":"Bad: Bonjour ${KEY}\r\nX: y"}`);
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  for (; i < answers.length; i += 1) {
    const [status, kind, unbilled] = answers[i];
    const err = await speech.synthesize(request()).then(
      () => assert.fail('resolved'),
      (e) => e,
    );
    assert.ok(err instanceof SpeechError, String(status));
    assert.equal(err.kind, kind, String(status));
    assert.equal(err.status, status);
    assert.equal(err.unbilled, unbilled, String(status));
    if (status === 429) assert.equal(err.retryAfterMs, 120_000);
    if (status === 503) assert.equal(err.retryAfterMs, undefined);
    const shown = `${err.message} ${err.detail ?? ''} ${err.code ?? ''}`;
    assert.ok(!shown.includes('Bonjour') && !shown.includes(KEY), shown);
  }
  // No retry: one request per call (a retry may be billed twice).
  assert.equal(srv.requests.length, answers.length);
});

test('a redirect is never followed (the Authorization header would go with it)', async (t) => {
  const other = await fakeDeepgram((req, body, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.end('ID3');
  });
  t.after(() => other.close());
  const srv = await fakeDeepgram((req, body, res) => {
    res.writeHead(307, { location: other.url.replace('127.0.0.1', 'localhost') });
    res.end();
  });
  t.after(() => srv.close());
  const err = await clientFor(srv)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(other.requests.length, 0);
});

test('an answer too large is cut at 5 MB; not MP3 or empty is refused, and counted as sent', async (t) => {
  let mode = 'huge';
  const srv = await fakeDeepgram((req, body, res) => {
    if (mode === 'declared') {
      // 64 MB announced, a few bytes sent, then silence: refused on the header,
      // without waiting for a body that never comes.
      res.writeHead(200, {
        'content-type': 'audio/mpeg',
        'content-length': String(64 * 1024 * 1024),
      });
      res.write(Buffer.from('ID3'));
    } else if (mode === 'huge') {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      const chunk = Buffer.alloc(256 * 1024, 1);
      let sent = 0;
      const pump = () => {
        while (sent < 64 * 1024 * 1024) {
          sent += chunk.length;
          if (!res.write(chunk)) return res.once('drain', pump);
        }
        res.end();
      };
      res.on('close', () => (srv.sentBeforeClose = sent));
      pump();
    } else if (mode === 'json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"not":"audio"}');
    } else {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end();
    }
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  let err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'too_large');
  // Maybe billed: no status, not unbilled, so the app keeps it counted.
  assert.equal(err.unbilled, false);
  assert.equal(err.status, undefined);
  // The read stopped: the server never wrote the 64 MB.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok((srv.sentBeforeClose ?? 0) < 32 * 1024 * 1024, `${srv.sentBeforeClose}`);
  mode = 'declared';
  err = await speech.synthesize(request(AbortSignal.timeout(2000))).catch((e) => e);
  assert.equal(err.kind, 'too_large');
  mode = 'json';
  err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(err.status, undefined);
  mode = 'empty';
  err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
});

test('a silent Deepgram is aborted by the signal; a refused connection was never sent', async (t) => {
  const srv = await fakeDeepgram(() => {}); // never answers
  t.after(() => srv.close());
  const started = performance.now();
  const err = await clientFor(srv)
    .synthesize(request(AbortSignal.timeout(300)))
    .catch((e) => e);
  assert.equal(err.kind, 'timeout');
  assert.ok(performance.now() - started < 5000);

  // A body that stalls after the headers is cut too.
  const stall = await fakeDeepgram((req, body, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.write(Buffer.from('ID3'));
  });
  t.after(() => stall.close());
  const cut = await clientFor(stall)
    .synthesize(request(AbortSignal.timeout(300)))
    .catch((e) => e);
  assert.equal(cut.kind, 'timeout');

  const closed = await fakeDeepgram(() => {});
  await closed.close();
  const net = await clientFor(closed)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(net.kind, 'network');
  assert.equal(net.code, 'ECONNREFUSED');
  assert.equal(net.sent, false);
  assert.equal(net.unbilled, false);
});

test('a connection cut after the request is sent: one request, network, sent', async (t) => {
  const srv = await fakeDeepgram((req) => req.socket.destroy());
  t.after(() => srv.close());
  const err = await clientFor(srv)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(err.kind, 'network');
  assert.equal(err.sent, true);
  assert.equal(srv.requests.length, 1);
});

test('classify: unknown codes kept out, not-sent codes recognised', () => {
  const odd = classifyNetwork(
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'x\r\ny' } }),
  );
  assert.equal(odd.code, 'network');
  assert.equal(odd.sent, true);
  const dns = classifyNetwork(
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
  );
  assert.equal(dns.sent, false);
  const aborted = classifyNetwork(new Error('x'), AbortSignal.abort());
  assert.equal(aborted.kind, 'timeout');
  assert.equal(classifyStatus(302).kind, 'bad_answer');
  assert.equal(classifyStatus(0).kind, 'bad_answer');
  assert.equal(classifyStatus(0).code, 'redirect');
  assert.equal(classifyStatus(200, undefined, 'opaqueredirect').kind, 'bad_answer');
  assert.equal(classifyStatus(401).detail, undefined);
  assert.equal(classifyStatus(302).unbilled, false);
  assert.equal(classifyStatus(0).unbilled, false);
});

test('the body of an error answer is never read: an endless 400 is dropped at once', async (t) => {
  let closed = false;
  const srv = await fakeDeepgram((req, body, res) => {
    res.writeHead(400, { 'content-type': 'text/plain' });
    const chunk = Buffer.alloc(64 * 1024, 65);
    const timer = setInterval(() => res.write(chunk), 5);
    res.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
  });
  t.after(() => srv.close());
  const started = performance.now();
  const err = await clientFor(srv)
    .synthesize(request(AbortSignal.timeout(3000)))
    .catch((e) => e);
  assert.equal(err.kind, 'invalid');
  assert.ok(performance.now() - started < 1500);
  const until = performance.now() + 2000;
  while (!closed && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
  assert.ok(closed, 'the server saw the answer dropped');
});

test('an MP3 under another usual name, octet-stream or none is accepted; HTML or non-MP3 bytes are not', async (t) => {
  let type = 'audio/mp3';
  let bytes = 'ID3';
  const srv = await fakeDeepgram((req, body, res) => {
    res.writeHead(200, type === null ? {} : { 'content-type': type });
    res.end(bytes);
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  for (type of [
    'audio/mp3',
    'Audio/MPEG; codec=mp3',
    'audio/mpeg3',
    'application/octet-stream',
    null,
  ]) {
    assert.equal((await speech.synthesize(request())).audio.toString(), 'ID3', String(type));
  }
  type = 'text/html';
  assert.equal((await speech.synthesize(request()).catch((e) => e)).kind, 'bad_answer');
  type = 'application/octet-stream';
  bytes = 'RIFF....WAVE';
  const err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(err.code, 'not_mp3');
});
