import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { normalizeBasePath, stripBasePath, withBasePath } from '../shared/basePath.ts';

test('shared basePath helpers handle root and subpath (/khaothi) cleanly', () => {
  assert.equal(normalizeBasePath(undefined), '');
  assert.equal(normalizeBasePath('/'), '');
  assert.equal(normalizeBasePath('/khaothi/'), '/khaothi');
  assert.equal(normalizeBasePath('khaothi'), '/khaothi');

  assert.equal(withBasePath('/api/auth/login', ''), '/api/auth/login');
  assert.equal(withBasePath('/', ''), '/');
  assert.equal(withBasePath('/api/auth/login', '/khaothi'), '/khaothi/api/auth/login');
  assert.equal(withBasePath('/', '/khaothi'), '/khaothi/');
  assert.equal(withBasePath('/?examId=42', '/khaothi'), '/khaothi/?examId=42');
  assert.equal(withBasePath('/khaothi/lop/12', '/khaothi'), '/khaothi/lop/12');

  assert.equal(stripBasePath('/khaothi', '/khaothi'), '/');
  assert.equal(stripBasePath('/khaothi/', '/khaothi'), '/');
  assert.equal(stripBasePath('/khaothi/lop/12', '/khaothi'), '/lop/12');
  assert.equal(stripBasePath('/lop/12', ''), '/lop/12');
});

test('production createApp supports external DB_PATH, BASE_PATH=/khaothi, SPA fallback, HTTPS proxy cookies, login rate limiting, and unbuffered SSE', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-prod-test-'));
  const externalDbDir = path.join(tmpRoot, 'persistent-db');
  const distFixtureDir = path.join(tmpRoot, 'dist');
  fs.mkdirSync(externalDbDir, { recursive: true });
  fs.mkdirSync(distFixtureDir, { recursive: true });
  fs.writeFileSync(
    path.join(distFixtureDir, 'index.html'),
    '<!doctype html><html><body><div id="root">SPA_OK</div></body></html>',
    'utf8'
  );

  process.env.DB_PATH = path.join(externalDbDir, 'custom_exam.db');
  delete process.env.KHAOTHI_DATA_DIR;
  process.env.SESSION_SECRET = 'test-secret-key-for-xampp-reverse-proxy-suite-32bytes';

  const { DB_PATH, DATA_DIR } = await import('../server/db.ts');
  const { createApp } = await import('../server/app.ts');

  assert.equal(DB_PATH, path.resolve(process.env.DB_PATH));
  assert.equal(DATA_DIR, path.resolve(externalDbDir));

  const app = await createApp({
    basePath: '/khaothi',
    distDir: distFixtureDir,
    enableViteDev: false,
    skipScheduler: true,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. SPA fallback under subpath & root
    const spaRootRes = await fetch(`${baseUrl}/khaothi/lop/12`);
    assert.equal(spaRootRes.status, 200);
    const spaHtml = await spaRootRes.text();
    assert.ok(spaHtml.includes('SPA_OK'));

    // 2. Non-existent API under subpath returns JSON 404 (not SPA HTML)
    const missingApiRes = await fetch(`${baseUrl}/khaothi/api/does-not-exist`);
    assert.equal(missingApiRes.status, 404);
    const missingApiJson = (await missingApiRes.json()) as { error?: string };
    assert.ok(typeof missingApiJson.error === 'string' && missingApiJson.error.length > 0);

    // 3. Bootstrap status & admin creation behind HTTPS reverse proxy headers
    const statusRes = await fetch(`${baseUrl}/khaothi/api/auth/bootstrap-status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { hasAdmin: boolean };
    assert.equal(statusJson.hasAdmin, false);

    const bootRes = await fetch(`${baseUrl}/khaothi/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({
        username: 'adminproxy',
        full_name: 'Admin Proxy',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const setCookieHeader = bootRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('ntpexion_session='), 'Expected HttpOnly session cookie');
    assert.ok(setCookieHeader.includes('HttpOnly'), 'Expected HttpOnly flag');
    assert.ok(setCookieHeader.includes('SameSite=Lax'), 'Expected SameSite=Lax flag');
    assert.ok(setCookieHeader.includes('Secure'), 'Expected Secure flag when X-Forwarded-Proto is https');

    const cookiePair = setCookieHeader.split(';')[0];

    // 4. Cookie-only auth on /api/auth/me works, and cross-origin mutation via cookie is blocked
    const meWithCookie = await fetch(`${baseUrl}/khaothi/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meWithCookie.status, 200);

    const crossOriginMutation = await fetch(`${baseUrl}/khaothi/api/auth/preferences`, {
      method: 'PUT',
      headers: {
        Cookie: cookiePair,
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ preferences: { language: 'vi' } }),
    });
    assert.equal(crossOriginMutation.status, 403);

    // 5. Login rate limit blocks repeated bad attempts with 429 and Retry-After
    for (let i = 0; i < 8; i++) {
      const badRes = await fetch(`${baseUrl}/khaothi/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.25',
        },
        body: JSON.stringify({ username: 'adminproxy', password: 'WrongPassword!' }),
      });
      assert.equal(badRes.status, 401);
    }

    const throttledRes = await fetch(`${baseUrl}/khaothi/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.25',
      },
      body: JSON.stringify({ username: 'adminproxy', password: 'WrongPassword!' }),
    });
    assert.equal(throttledRes.status, 429);
    assert.ok(throttledRes.headers.get('retry-after'));
    const throttledJson = (await throttledRes.json()) as { code?: string };
    assert.equal(throttledJson.code, 'AUTH_LOGIN_RATE_LIMITED');

    // Different IP still succeeds and resets nicely
    const goodLogin = await fetch(`${baseUrl}/khaothi/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.99',
      },
      body: JSON.stringify({ username: 'adminproxy', password: 'StrongPassword123' }),
    });
    assert.equal(goodLogin.status, 200);
    const goodBody = (await goodLogin.json()) as { token: string };

    // 6. SSE notification stream returns non-buffered headers under subpath
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/khaothi/api/notifications/stream`, {
      headers: { Authorization: `Bearer ${goodBody.token}` },
      signal: sseController.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
    assert.equal(sseRes.headers.get('x-accel-buffering'), 'no');
    assert.ok((sseRes.headers.get('cache-control') || '').includes('no-transform'));

    const reader = sseRes.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    const firstText = new TextDecoder().decode(firstChunk.value || new Uint8Array());
    assert.ok(firstText.includes('event: notifications'));
    sseController.abort();

    // 7. DB file was actually created at external DB_PATH
    assert.equal(fs.existsSync(DB_PATH), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
