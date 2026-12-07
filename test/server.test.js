import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

let provider;
let app;
let origin;
let providerOrigin;
let serverLogs = '';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}
function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

before(async () => {
  provider = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
      res.writeHead(404).end(); return;
    }
    assert.equal(req.headers.authorization, 'Bearer test-key');
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    assert.equal(payload.model, 'test-model');
    assert.equal(payload.stream, true);
    assert.equal(payload.messages[0].role, 'system');
    assert.equal(payload.messages.at(-1).content, 'Say hello');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
    res.write('data: {"choices":[{"delta":{"content":" from JoaquinGPT."}}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
  const providerPort = await listen(provider);
  providerOrigin = `http://127.0.0.1:${providerPort}`;
  const appPort = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const selected = probe.address().port;
      probe.close(() => resolve(selected));
    });
  });
  origin = `http://127.0.0.1:${appPort}`;
  app = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(appPort), OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${providerOrigin}/v1`, OPENAI_MODEL: 'test-model' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  app.stdout.on('data', (chunk) => { serverLogs += chunk; });
  app.stderr.on('data', (chunk) => { serverLogs += chunk; });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${origin}/api/config`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`JoaquinGPT server did not start. ${serverLogs}`);
});

after(async () => {
  if (app && app.exitCode === null) app.kill('SIGTERM');
  if (provider?.listening) await close(provider);
});

test('serves the JoaquinGPT interface and safe provider configuration', async () => {
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Good to have/);
  assert.equal((await fetch(`${origin}/styles.css`)).status, 200);
  assert.equal((await fetch(`${origin}/app.js`)).status, 200);
  const config = await fetch(`${origin}/api/config`).then((response) => response.json());
  assert.deepEqual(config, { configured: true, model: 'test-model', provider: 'Local model' });
  assert.equal(JSON.stringify(config).includes('test-key'), false);
});

test('validates chat requests and streams a real provider response', async () => {
  const bad = await fetch(`${origin}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /valid JSON/);

  const invalid = await fetch(`${origin}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'system', content: 'not allowed' }] }) });
  assert.equal(invalid.status, 400);

  const response = await fetch(`${origin}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Say hello' }] }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const output = await response.text();
  assert.match(output, /Hello/);
  assert.match(output, /from JoaquinGPT/);
  assert.match(output, /\[DONE\]/);
});

test('rejects oversized payloads and blocks path traversal', async () => {
  const large = await fetch(`${origin}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(1_000_100) }] }) });
  assert.equal(large.status, 413);
  const traversal = await fetch(`${origin}/..%2f.env`);
  assert.equal(traversal.status, 404);
});
