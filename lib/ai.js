const SYSTEM_PROMPT = `You are JoaquinGPT, a capable, thoughtful, and friendly AI assistant. Give accurate, useful answers tailored to the user's needs. Be clear and direct, explain reasoning when it helps, and acknowledge uncertainty rather than inventing facts. For coding tasks, provide working solutions and mention important assumptions. Use Markdown when it improves readability. Never claim to have taken actions you cannot take.`;
const MAX_BODY_BYTES = 1_000_000;

function settings() {
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const base = new URL(baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('OPENAI_BASE_URL must be an HTTP(S) API base URL without embedded credentials.');
  }
  return {
    baseUrl,
    base,
    isLoopback: ['localhost', '127.0.0.1', '::1'].includes(base.hostname),
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  };
}

export function getConfig() {
  const { apiKey, base, isLoopback, model } = settings();
  return { configured: Boolean(apiKey || isLoopback), model, provider: isLoopback ? 'Local model' : base.hostname };
}

function sendJson(res, status, data) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  // Vercel's Node runtime may populate req.body before invoking the handler.
  if (req.body !== undefined) {
    let parsed;
    if (typeof req.body === 'object' && req.body !== null) parsed = req.body;
    else {
      const raw = String(req.body);
      if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw Object.assign(new Error('Request is too large.'), { status: 413 });
      try { parsed = JSON.parse(raw); }
      catch { throw Object.assign(new Error('Please send a valid JSON request.'), { status: 400 }); }
    }
    if (Buffer.byteLength(JSON.stringify(parsed)) > MAX_BODY_BYTES) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    return parsed;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Please send a valid JSON request.'), { status: 400 }); }
}

function safeErrorMessage(message, model) {
  if (/incorrect api key|invalid_api_key|authentication/i.test(message)) return 'The provider rejected the API key. Check OPENAI_API_KEY in your deployment environment variables.';
  if (/model.*(not found|does not exist)|model_not_found/i.test(message)) return `The model “${model}” was not found. Check OPENAI_MODEL and the models available to your provider.`;
  return message.slice(0, 500) || 'The AI provider returned an unexpected error.';
}

export async function handleChat(req, res) {
  let config;
  try { config = settings(); }
  catch (error) { return sendJson(res, 500, { error: error.message }); }
  const { baseUrl, base, isLoopback, apiKey, model } = config;
  if (!apiKey && !(isLoopback && /\/v1$/.test(base.pathname))) {
    return sendJson(res, 503, { error: 'JoaquinGPT is not connected to an AI provider yet. Add OPENAI_API_KEY to your deployment environment variables, or configure local Ollama for local development.' });
  }

  let body;
  try { body = await readJson(req); }
  catch (error) { return sendJson(res, error.status || 400, { error: error.message }); }
  if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 60) {
    return sendJson(res, 400, { error: 'Send between 1 and 60 conversation messages.' });
  }
  const messages = body.messages.map((message) => {
    if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string') return null;
    return { role: message.role, content: message.content.slice(0, 30_000) };
  });
  if (messages.some((message) => !message) || messages.at(-1)?.role !== 'user') {
    return sendJson(res, 400, { error: 'Conversation messages must have valid user/assistant roles and end with a user message.' });
  }

  const controller = new AbortController();
  req.on?.('aborted', () => controller.abort());
  res.on?.('close', () => { if (!res.writableEnded) controller.abort(); });
  let upstream;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, stream: true, temperature: 0.7, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages] }),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    return sendJson(res, 502, { error: isLoopback ? 'Could not reach your local AI server. Make sure Ollama is running and the model is installed.' : `Could not reach the AI provider: ${error.message}` });
  }
  if (!upstream.ok) {
    let detail = '';
    try { const payload = await upstream.json(); detail = payload?.error?.message || payload?.message || ''; } catch {}
    return sendJson(res, upstream.status >= 500 ? 502 : upstream.status, { error: safeErrorMessage(detail || `AI provider error (${upstream.status}).`, model) });
  }
  if (!upstream.body) return sendJson(res, 502, { error: 'The AI provider did not return a response stream.' });

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || '';
      for (const event of events) {
        for (const line of event.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') { res.write('data: [DONE]\n\n'); continue; }
          try {
            const parsed = JSON.parse(data);
            const text = parsed.choices?.[0]?.delta?.content;
            if (typeof text === 'string' && text) res.write(`data: ${JSON.stringify({ text })}\n\n`);
            const reason = parsed.choices?.[0]?.finish_reason;
            if (reason && reason !== 'stop' && reason !== 'length') res.write(`data: ${JSON.stringify({ finish_reason: reason })}\n\n`);
          } catch { /* Ignore provider metadata and incomplete keep-alives. */ }
        }
      }
    }
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        try {
          const parsed = JSON.parse(data);
          const text = parsed.choices?.[0]?.delta?.content;
          if (typeof text === 'string' && text) res.write(`data: ${JSON.stringify({ text })}\n\n`);
        } catch {}
      }
    }
    if (!res.destroyed) res.end();
  } catch (error) {
    if (!controller.signal.aborted && !res.destroyed) {
      res.write(`data: ${JSON.stringify({ error: `Stream interrupted: ${error.message}` })}\n\n`);
      res.end();
    }
  } finally {
    reader.releaseLock();
  }
}
