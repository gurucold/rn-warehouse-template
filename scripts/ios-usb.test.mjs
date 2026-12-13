import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { selectUsbAddress, rewriteConfig, parseOptions, createApiRelay, createMetroRelay } from './ios-usb.mjs';

test('USB discovery never selects Wi-Fi and rejects ambiguous physical links', () => {
  const entry = address => [{ family: 'IPv4', internal: false, address }];
  const interfaces = { en0: entry('169.254.5.2'), en9: entry('192.168.1.2'), en10: entry('169.254.43.183') };
  assert.deepEqual(selectUsbAddress('"BSD Name" = "en10"', interfaces), { name: 'en10', address: '169.254.43.183' });
  assert.equal(selectUsbAddress('"BSD Name" = "en9"', interfaces), null);
  assert.equal(selectUsbAddress('', interfaces), null);
  assert.throws(() => selectUsbAddress('"BSD Name" = "en0"\n"BSD Name" = "en10"', interfaces), /Multiple/);
});

test('configuration changes exact local origins only, preserving signed paths', () => {
  const input = { a: 'http://localhost:28000/storage/v1/object/sign/demo?a=b', b: ['ws://127.0.0.1:28000/realtime', 'http://localhost:280001/x', 'https://example.test/x'], c: null };
  assert.deepEqual(rewriteConfig(input, 28000, 'http://169.254.43.183:28000'), {
    a: 'http://169.254.43.183:28000/storage/v1/object/sign/demo?a=b',
    b: ['ws://169.254.43.183:28000/realtime', 'http://localhost:280001/x', 'https://example.test/x'], c: null,
  });
});

test('ports must be distinct, unprivileged, and valid', () => {
  assert.equal(parseOptions(['start', '--api-port', '28000']).apiPort, 28000);
  for (const args of [['start', '--api-port', '80'], ['start', '--api-port', '8081'], ['start', '--bad', '9000'], ['bad']]) {
    assert.throws(() => parseOptions(args));
  }
});

test('relay preserves request method/body and document bytes; rewrites only configuration', async t => {
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/functions/v1/get-config' || req.url === '/functions/v1/generate-grn-pdf') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ api: `http://localhost:${upstream.address().port}/storage` }));
      } else { res.setHeader('X-Method', req.method); res.end(Buffer.concat(chunks)); }
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => upstream.close());
  const relay = createApiRelay({ apiPort: upstream.address().port, publicOrigin: 'http://169.254.43.183:28000' });
  await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
  t.after(() => relay.close());
  const base = `http://127.0.0.1:${relay.address().port}`;
  const config = await fetch(base + '/functions/v1/get-config');
  assert.deepEqual(await config.json(), { api: 'http://169.254.43.183:28000/storage' });
  const pdfLink = await fetch(base + '/functions/v1/generate-grn-pdf', { method: 'POST' });
  assert.deepEqual(await pdfLink.json(), { api: 'http://169.254.43.183:28000/storage' });
  const bytes = Buffer.from([0, 255, 3, 128, 9]);
  const file = await fetch(base + '/private.pdf', { method: 'POST', body: bytes });
  assert.equal(file.headers.get('x-method'), 'POST');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
});

test('USB plugin emits valid debug Swift for explicit and implicit return templates', () => {
  const require = createRequire(import.meta.url);
  const withIosUsb = require('../plugins/with-ios-usb.js');
  const original = process.env.WAREHOUSE_IOS_USB_HOST;
  try {
    process.env.WAREHOUSE_IOS_USB_HOST = '169.254.43.183:8081';
    for (const prefix of ['', 'return ']) {
      const config = withIosUsb({ name: 'Test', slug: 'test' });
      const content = `#if DEBUG\n    ${prefix}RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")\n#else\n    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")\n#endif`;
      assert.ok(config.mods.ios.appDelegate);
      const patched = withIosUsb.patchBundle(content);
      assert.ok(patched.includes('#if DEBUG\n    if let host'));
      assert.ok(!patched.includes('return if let'));
      assert.ok(patched.includes('#else\n    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")'));
      assert.equal(withIosUsb.patchBundle(patched), patched);
    }
    process.env.WAREHOUSE_IOS_USB_HOST = '192.168.1.2:8081';
    assert.throws(() => withIosUsb({ name: 'Test', slug: 'test' }), /USB link-local/);
  } finally {
    if (original === undefined) delete process.env.WAREHOUSE_IOS_USB_HOST;
    else process.env.WAREHOUSE_IOS_USB_HOST = original;
  }
});

const ALLOWED_METRO_HOST = '169.254.43.183:8081';
const SAMPLE_WS_KEY = Buffer.from('the sample nonce').toString('base64');

async function listenLoopback(t, server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  t.after(() => new Promise(resolve => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  }));
  return server.address().port;
}

async function getClosedLoopbackPort() {
  const probe = http.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      probe.removeListener('error', reject);
      resolve();
    });
  });
  const { port } = probe.address();
  await new Promise(resolve => probe.close(() => resolve()));
  return port;
}

function sendHttpRequest(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port, path, method, agent: false,
      headers: { connection: 'close', ...headers },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        statusMessage: res.statusMessage,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function sendRawSocket(t, port, rawRequest) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    t.after(() => socket.destroy());
    const chunks = [];
    socket.on('error', reject);
    socket.on('data', chunk => chunks.push(chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('connect', () => socket.write(rawRequest));
  });
}

function wsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  assert.ok(payload.length < 126);
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

function readSocketBytes(socket, minBytes) {
  if (minBytes <= 0) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const onData = chunk => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= minBytes) {
        cleanup();
        resolve(Buffer.concat(chunks));
      }
    };
    const onError = err => { cleanup(); reject(err); };
    const onClose = () => {
      cleanup();
      if (total >= minBytes) resolve(Buffer.concat(chunks));
      else reject(new Error(`Socket closed after ${total} bytes (expected ${minBytes})`));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

test('Metro relay forwards valid-Host HTTP requests and rewrites Host to 127.0.0.1:<upstreamPort>', async t => {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        host: req.headers.host,
        customHeader: req.headers['x-client'],
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(201, { 'Content-Type': 'application/json', 'X-Metro-Reply': 'ok' });
      res.end(JSON.stringify({ bundle: 'ready' }));
    });
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  const response = await sendHttpRequest(relayPort, {
    method: 'POST',
    path: '/index.bundle?platform=ios&dev=true',
    headers: { host: ALLOWED_METRO_HOST, 'x-client': 'expo-dev' },
    body: 'hmr-client-payload',
  });

  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    method: 'POST',
    url: '/index.bundle?platform=ios&dev=true',
    host: `127.0.0.1:${upstreamPort}`,
    customHeader: 'expo-dev',
    body: 'hmr-client-payload',
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.headers['content-type'], 'application/json');
  assert.equal(response.headers['x-metro-reply'], 'ok');
  assert.deepEqual(JSON.parse(response.body.toString('utf8')), { bundle: 'ready' });
});

test('Metro relay rejects missing or mismatched Host on HTTP requests with 403 without hitting upstream', async t => {
  let upstreamHits = 0;
  const upstream = http.createServer((_req, res) => {
    upstreamHits += 1;
    res.end('should-not-reach');
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  for (const host of ['evil.test:8081', '127.0.0.1:8081', '169.254.43.183:8082']) {
    const res = await sendHttpRequest(relayPort, { path: '/status', headers: { host } });
    assert.equal(res.statusCode, 403, `expected 403 for Host ${host}`);
  }

  const noHostRaw = await sendRawSocket(t, relayPort, 'GET /status HTTP/1.0\r\n\r\n');
  assert.match(noHostRaw, /^HTTP\/1\.1 403 /);

  const whitespaceHostRaw = await sendRawSocket(
    t, relayPort, `GET /status HTTP/1.1\r\nHost: ${ALLOWED_METRO_HOST} extra\r\nConnection: close\r\n\r\n`,
  );
  assert.match(whitespaceHostRaw, /^HTTP\/1\.1 403 /);

  assert.equal(upstreamHits, 0);
});

test('Metro relay rejects unsafe paths on HTTP and WebSocket upgrade with 400 without hitting upstream', async t => {
  let upstreamHits = 0;
  const upstream = http.createServer((_req, res) => {
    upstreamHits += 1;
    res.end('ok');
  });
  upstream.on('upgrade', (_req, socket) => {
    upstreamHits += 1;
    socket.destroy();
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  const httpRes = await sendHttpRequest(relayPort, {
    path: '//evil/path',
    headers: { host: ALLOWED_METRO_HOST },
  });
  assert.equal(httpRes.statusCode, 400);

  const wsResRaw = await sendRawSocket(
    t, relayPort,
    `GET //evil/path HTTP/1.1\r\nHost: ${ALLOWED_METRO_HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
  );
  assert.match(wsResRaw, /^HTTP\/1\.1 400 Bad Request\r\n/);
  assert.equal(upstreamHits, 0);
});

test('Metro relay proxies valid-Host WebSocket upgrade (/hot), rewrites Host, and relays bidirectional frames', async t => {
  let seenUpgrade;
  let upstreamSocketRef;
  const clientFrame = wsTextFrame('client->metro');
  const serverFrame = wsTextFrame('metro->client');
  const echoFrame = wsTextFrame('echo:client->metro');
  let upstreamReceivedPromise;

  const upstream = http.createServer();
  upstream.on('upgrade', (req, socket) => {
    upstreamSocketRef = socket;
    t.after(() => socket.destroy());
    seenUpgrade = { url: req.url, host: req.headers.host };
    upstreamReceivedPromise = readSocketBytes(socket, clientFrame.length);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + 'Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n',
    );
    socket.write(serverFrame);
    upstreamReceivedPromise.then(() => {
      if (!socket.destroyed) socket.write(echoFrame);
    }, () => {});
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  const expectedServerBytes = Buffer.concat([serverFrame, echoFrame]);
  const upgradeResult = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: relayPort,
      path: '/hot',
      method: 'GET',
      agent: false,
      headers: {
        host: ALLOWED_METRO_HOST,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-key': SAMPLE_WS_KEY,
        'sec-websocket-version': '13',
      },
    });
    req.on('error', reject);
    req.on('response', res => {
      res.resume();
      reject(new Error(`Expected 101 upgrade, got ${res.statusCode}`));
    });
    req.on('upgrade', async (res, socket, head) => {
      t.after(() => socket.destroy());
      try {
        const fromServerPromise = readSocketBytes(socket, expectedServerBytes.length - head.length);
        socket.write(clientFrame);
        const [upstreamReceived, clientTail] = await Promise.all([upstreamReceivedPromise, fromServerPromise]);
        const clientReceived = Buffer.concat([head, clientTail]);
        socket.destroy();
        upstreamSocketRef.destroy();
        resolve({
          statusCode: res.statusCode,
          statusMessage: res.statusMessage,
          headers: res.headers,
          upstreamReceived,
          clientReceived,
        });
      } catch (error) {
        reject(error);
      }
    });
    req.end();
  });

  assert.deepEqual(seenUpgrade, { url: '/hot', host: `127.0.0.1:${upstreamPort}` });
  assert.equal(upgradeResult.statusCode, 101);
  assert.equal(upgradeResult.statusMessage, 'Switching Protocols');
  assert.equal(upgradeResult.headers.upgrade?.toLowerCase(), 'websocket');
  assert.equal(upgradeResult.headers.connection?.toLowerCase(), 'upgrade');
  assert.deepEqual(upgradeResult.upstreamReceived, clientFrame);
  assert.deepEqual(upgradeResult.clientReceived, expectedServerBytes);
});

test('Metro relay rejects missing or mismatched Host on WebSocket upgrade with 403 Forbidden without hitting upstream', async t => {
  let upstreamHits = 0;
  const upstream = http.createServer((_req, res) => {
    upstreamHits += 1;
    res.end('no');
  });
  upstream.on('upgrade', (_req, socket) => {
    upstreamHits += 1;
    socket.destroy();
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  for (const host of ['evil.test:8081', '127.0.0.1:8081']) {
    const raw = await sendRawSocket(
      t, relayPort,
      `GET /hot HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
    );
    assert.match(raw, /^HTTP\/1\.1 403 Forbidden\r\n/, `expected 403 Forbidden for Host ${host}`);
  }

  const noHostRaw = await sendRawSocket(
    t, relayPort,
    'GET /hot HTTP/1.0\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
  );
  assert.match(noHostRaw, /^HTTP\/1\.1 403 Forbidden\r\n/);
  assert.equal(upstreamHits, 0);
});

test('Metro relay forwards non-101 upstream response on WebSocket upgrade cleanly', async t => {
  const upstream = http.createServer();
  upstream.on('upgrade', (_req, socket) => {
    socket.end(
      'HTTP/1.1 404 Not Found\r\n'
      + 'Content-Type: text/plain\r\n'
      + 'Content-Length: 17\r\n'
      + 'Connection: close\r\n\r\n'
      + 'no-such-websocket',
    );
  });
  const upstreamPort = await listenLoopback(t, upstream);
  const relay = createMetroRelay({ internalMetroPort: upstreamPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  const response = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: relayPort,
      path: '/unknown-ws',
      method: 'GET',
      agent: false,
      headers: {
        host: ALLOWED_METRO_HOST,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-key': SAMPLE_WS_KEY,
        'sec-websocket-version': '13',
      },
    });
    req.on('error', reject);
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      reject(new Error('Expected non-101 HTTP response, not upgrade'));
    });
    req.on('response', res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        statusMessage: res.statusMessage,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.end();
  });

  assert.equal(response.statusCode, 404);
  assert.equal(response.statusMessage, 'Not Found');
  assert.equal(response.headers['content-type'], 'text/plain');
  assert.equal(response.body, 'no-such-websocket');
});

test('Metro relay returns 502 when upstream is unreachable on HTTP and WebSocket upgrade', async t => {
  const closedPort = await getClosedLoopbackPort();
  const relay = createMetroRelay({ internalMetroPort: closedPort, allowedHost: ALLOWED_METRO_HOST });
  const relayPort = await listenLoopback(t, relay);

  const httpRes = await sendHttpRequest(relayPort, {
    path: '/status',
    headers: { host: ALLOWED_METRO_HOST },
  });
  assert.equal(httpRes.statusCode, 502);
  assert.equal(httpRes.body.toString('utf8'), 'Local Metro unavailable');

  const wsRaw = await sendRawSocket(
    t, relayPort,
    `GET /hot HTTP/1.1\r\nHost: ${ALLOWED_METRO_HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
  );
  assert.match(wsRaw, /^HTTP\/1\.1 502 Bad Gateway\r\n/);
});
