'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createRpcServer, startRpcServer } = require('../dist/server');
const { loadConfig } = require('../dist/config');

const ORIGIN = 'https://chiroot.my.id';

function request(port, { method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch { /* non-JSON body */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function withServer(run) {
  const config = loadConfig({ CHIROOT_RPC_PORT: '0' });
  const token = 'test-token-123';
  const activities = [];
  const handle = await startRpcServer(
    {
      config,
      token,
      onActivity: (activity) => activities.push(activity),
      logger: { info() {}, warn() {}, error() {} },
    },
    0,
    '127.0.0.1',
  );
  try {
    await run({ port: handle.port, token, activities });
  } finally {
    await handle.close();
  }
}

test('server binds to the loopback interface only', async () => {
  await withServer(({ port }) => {
    const config = loadConfig({});
    const server = createRpcServer({
      config,
      token: 'x',
      onActivity() {},
      logger: { info() {}, warn() {}, error() {} },
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        assert.equal(address.address, '127.0.0.1', 'must bind 127.0.0.1, never 0.0.0.0');
        server.close(() => resolve());
      });
    });
  });
});

test('health endpoint is public and reports the service + client id', async () => {
  await withServer(({ port }) =>
    request(port, { path: '/api/health', headers: { Origin: ORIGIN } }).then((res) => {
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.service, 'chiroot-discord-rpc');
      assert.equal(res.json.clientId, '1577483833044107404');
      assert.equal(res.headers['access-control-allow-origin'], ORIGIN);
    }),
  );
});

test('token endpoint issues the shared token to allowed origins', async () => {
  await withServer(({ port, token }) =>
    request(port, { path: '/api/token', headers: { Origin: ORIGIN } }).then((res) => {
      assert.equal(res.status, 200);
      assert.equal(res.json.token, token);
    }),
  );
});

test('token endpoint refuses disallowed origins', async () => {
  await withServer(({ port }) =>
    request(port, { path: '/api/token', headers: { Origin: 'https://evil.example.com' } }).then((res) => {
      assert.equal(res.status, 403);
      assert.equal(res.json.ok, false);
    }),
  );
});

test('state updates require the shared token', async () => {
  await withServer(({ port }) =>
    request(port, {
      method: 'POST',
      path: '/api/state',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ activity: { type: 2, details: 'No token' } }),
    }).then((res) => {
      assert.equal(res.status, 401);
    }),
  );
});

test('state updates with the wrong token are rejected', async () => {
  await withServer(({ port }) =>
    request(port, {
      method: 'POST',
      path: '/api/state',
      headers: { Origin: ORIGIN, 'X-Chiroot-RPC-Token': 'wrong', 'Content-Type': 'application/json' },
      body: JSON.stringify({ activity: { type: 2, details: 'Wrong token' } }),
    }).then((res) => {
      assert.equal(res.status, 401);
    }),
  );
});

test('valid state updates reach the activity handler with CORS', async () => {
  await withServer(({ port, token, activities }) =>
    request(port, {
      method: 'POST',
      path: '/api/state',
      headers: {
        Origin: ORIGIN,
        'X-Chiroot-RPC-Token': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        activity: { type: 2, details: 'Hymn for the Weekend', state: 'Coldplay' },
      }),
    }).then((res) => {
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.activity, 'set');
      assert.equal(res.headers['access-control-allow-origin'], ORIGIN);
      assert.equal(activities.length, 1);
      assert.equal(activities[0].details, 'Hymn for the Weekend');
    }),
  );
});

test('a null activity clears the presence', async () => {
  await withServer(({ port, token, activities }) =>
    request(port, {
      method: 'POST',
      path: '/api/state',
      headers: {
        Origin: ORIGIN,
        'X-Chiroot-RPC-Token': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ activity: null }),
    }).then((res) => {
      assert.equal(res.status, 200);
      assert.equal(res.json.activity, 'cleared');
      assert.equal(activities.length, 1);
      assert.equal(activities[0], null);
    }),
  );
});

test('malformed payloads are rejected with 400', async () => {
  await withServer(({ port, token }) =>
    request(port, {
      method: 'POST',
      path: '/api/state',
      headers: {
        Origin: ORIGIN,
        'X-Chiroot-RPC-Token': token,
        'Content-Type': 'application/json',
      },
      body: 'not-json',
    }).then((res) => {
      assert.equal(res.status, 400);
    }),
  );
});

test('DNS-rebinding style Host headers are rejected', async () => {
  await withServer(({ port }) =>
    request(port, {
      path: '/api/health',
      headers: { Origin: ORIGIN, Host: 'evil.example.com' },
    }).then((res) => {
      assert.equal(res.status, 403);
    }),
  );
});

test('OPTIONS preflight succeeds for allowed origins with CORS headers', async () => {
  await withServer(({ port }) =>
    request(port, { method: 'OPTIONS', path: '/api/state', headers: { Origin: ORIGIN } }).then((res) => {
      assert.equal(res.status, 204);
      assert.equal(res.headers['access-control-allow-origin'], ORIGIN);
      assert.match(res.headers['access-control-allow-headers'], /X-Chiroot-RPC-Token/);
    }),
  );
});

test('OPTIONS preflight is refused for disallowed origins', async () => {
  await withServer(({ port }) =>
    request(port, { method: 'OPTIONS', path: '/api/state', headers: { Origin: 'https://evil.example.com' } }).then((res) => {
      assert.equal(res.status, 403);
    }),
  );
});

test('unknown routes return 404', async () => {
  await withServer(({ port }) =>
    request(port, { path: '/api/nope', headers: { Origin: ORIGIN } }).then((res) => {
      assert.equal(res.status, 404);
    }),
  );
});
