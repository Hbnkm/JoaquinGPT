import test from 'node:test';
import assert from 'node:assert/strict';
import chatHandler from '../api/chat.js';
import configHandler from '../api/config.js';

function mockResponse() {
  return {
    headers: {},
    statusCode: 200,
    payload: undefined,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; this.writableEnded = true; return this; },
    writeHead(code, headers) { this.statusCode = code; Object.assign(this.headers, headers); return this; },
    end(body = '') { this.payload = body; this.writableEnded = true; return this; },
    on() {},
  };
}

test('Vercel functions respond with config and useful method/body errors', async () => {
  const original = Object.fromEntries(['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL'].map((key) => [key, process.env[key]]));
  try {
    process.env.OPENAI_API_KEY = '';
    process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1';
    process.env.OPENAI_MODEL = 'test-model';

    const configResponse = mockResponse();
    configHandler({ method: 'GET' }, configResponse);
    assert.equal(configResponse.statusCode, 200);
    assert.deepEqual(configResponse.payload, { configured: false, model: 'test-model', provider: 'api.openai.com' });
    assert.equal(configResponse.headers['cache-control'], 'no-store');

    const wrongMethod = mockResponse();
    chatHandler({ method: 'GET' }, wrongMethod);
    assert.equal(wrongMethod.statusCode, 405);
    assert.equal(wrongMethod.headers.allow, 'POST');

    process.env.OPENAI_API_KEY = 'test-key';
    const badMessages = mockResponse();
    await chatHandler({ method: 'POST', body: { messages: [{ role: 'system', content: 'invalid' }] }, on() {} }, badMessages);
    assert.equal(badMessages.statusCode, 400);
    assert.match(JSON.parse(badMessages.payload).error, /valid user\/assistant roles/);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
