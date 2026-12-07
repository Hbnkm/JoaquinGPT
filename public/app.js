const $ = (selector) => document.querySelector(selector);
const elements = {
  welcome: $('#welcome'), messages: $('#messages'), form: $('#chat-form'), input: $('#prompt-input'), send: $('#send-button'),
  history: $('#history-list'), connection: $('#connection-card'), connectionTitle: $('#connection-title'),
  connectionSubtitle: $('#connection-subtitle'), model: $('#model-name'), toast: $('#toast'), sidebar: $('#sidebar'),
};
const STORAGE_KEY = 'joaquingpt.chats.v1';
let chats = loadChats();
let activeId = null;
let isStreaming = false;
let activeController = null;
let toastTimer;

function loadChats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((chat) => chat && typeof chat.id === 'string' && Array.isArray(chat.messages)) : [];
  } catch { return []; }
}
function saveChats() { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats.slice(0, 40))); }
function makeId() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function activeChat() { return chats.find((chat) => chat.id === activeId); }
function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 2600);
}
function setActive(id) {
  activeId = id;
  const chat = activeChat();
  elements.welcome.hidden = Boolean(chat);
  elements.messages.hidden = !chat;
  renderMessages();
  renderHistory();
  closeSidebar();
}
function newChat() {
  if (isStreaming) stopGeneration();
  activeId = null;
  elements.welcome.hidden = false;
  elements.messages.hidden = true;
  elements.messages.innerHTML = '';
  renderHistory();
  elements.input.focus();
  closeSidebar();
}
function getTitle(chat) {
  const first = chat.messages.find((message) => message.role === 'user')?.content || 'New conversation';
  return first.replace(/\s+/g, ' ').slice(0, 38) + (first.length > 38 ? '…' : '');
}
function renderHistory() {
  if (!chats.length) {
    elements.history.innerHTML = '<div class="empty-history">Your conversations will find a home here.</div>';
    return;
  }
  elements.history.replaceChildren(...chats.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((chat) => {
    const button = document.createElement('button');
    button.className = `history-item${chat.id === activeId ? ' active' : ''}`;
    button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-1 2 1-5A7.5 7.5 0 1 1 20 11.5Z"/></svg>';
    const title = document.createElement('span');
    title.className = 'history-title'; title.textContent = getTitle(chat);
    button.append(title);
    button.addEventListener('click', () => setActive(chat.id));
    return button;
  }));
}
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function inlineMarkdown(text) {
  let safe = escapeHtml(text);
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
  safe = safe.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>').replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
  return safe;
}
function renderMarkdown(text) {
  const codeBlocks = [];
  let source = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_match, language, code) => {
    const index = codeBlocks.push({ language: language.trim(), code }) - 1;
    return `\n\n@@CODE${index}@@\n\n`;
  });
  const blocks = source.trim().split(/\n\s*\n/).filter(Boolean);
  const html = blocks.map((block) => {
    const codeMatch = block.match(/^@@CODE(\d+)@@$/);
    if (codeMatch && codeBlocks[Number(codeMatch[1])]) {
      const code = codeBlocks[Number(codeMatch[1])];
      return `<div class="code-wrap"><button class="copy-code" type="button">Copy</button>${code.language ? `<div class="code-lang">${escapeHtml(code.language)}</div>` : ''}<pre><code>${escapeHtml(code.code.replace(/\n$/, ''))}</code></pre></div>`;
    }
    const lines = block.split('\n');
    if (lines.every((line) => /^\s*[-*+]\s+/.test(line))) return `<ul>${lines.map((line) => `<li>${inlineMarkdown(line.replace(/^\s*[-*+]\s+/, ''))}</li>`).join('')}</ul>`;
    if (lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) return `<ol>${lines.map((line) => `<li>${inlineMarkdown(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    if (lines.every((line) => /^\s*>/.test(line))) return `<blockquote>${lines.map((line) => inlineMarkdown(line.replace(/^\s*>\s?/, ''))).join('<br>')}</blockquote>`;
    if (lines.length === 1 && /^#{1,3}\s/.test(lines[0])) {
      const level = lines[0].match(/^#+/)[0].length;
      return `<h${level}>${inlineMarkdown(lines[0].replace(/^#{1,3}\s+/, ''))}</h${level}>`;
    }
    return `<p>${lines.map(inlineMarkdown).join('<br>')}</p>`;
  });
  return html.join('');
}
function createMessageElement(message, index) {
  const wrapper = document.createElement('article');
  wrapper.className = `message ${message.role}`;
  const avatar = document.createElement('div'); avatar.className = 'message-avatar'; avatar.textContent = message.role === 'user' ? 'Y' : '✳';
  const body = document.createElement('div'); body.className = 'message-body';
  const meta = document.createElement('div'); meta.className = 'message-meta'; meta.textContent = message.role === 'user' ? 'You' : 'JoaquinGPT';
  const content = document.createElement('div'); content.className = 'message-content';
  if (message.pending && !message.content) content.innerHTML = '<div class="typing-indicator"><span></span><span></span><span></span></div>';
  else if (message.role === 'assistant') content.innerHTML = renderMarkdown(message.content || '');
  else content.textContent = message.content;
  body.append(meta, content);
  if (message.role === 'assistant' && message.content && !message.pending) {
    const actions = document.createElement('div'); actions.className = 'message-actions';
    const copy = document.createElement('button'); copy.className = 'message-action'; copy.textContent = 'Copy';
    copy.addEventListener('click', async () => { await navigator.clipboard?.writeText(message.content); showToast('Copied to clipboard'); });
    actions.append(copy);
    if (index === activeChat()?.messages.length - 1 && !isStreaming) {
      const retry = document.createElement('button'); retry.className = 'message-action'; retry.textContent = 'Try again';
      retry.addEventListener('click', () => regenerate()); actions.append(retry);
    }
    body.append(actions);
  }
  wrapper.append(avatar, body);
  wrapper.querySelectorAll('.copy-code').forEach((button) => button.addEventListener('click', async () => {
    const code = button.parentElement.querySelector('code').textContent;
    await navigator.clipboard?.writeText(code); button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy'; }, 1400);
  }));
  return wrapper;
}
function renderMessages() {
  const chat = activeChat();
  if (!chat) return;
  elements.messages.replaceChildren(...chat.messages.map(createMessageElement));
  requestAnimationFrame(() => { $('#chat-viewport').scrollTop = $('#chat-viewport').scrollHeight; });
}
function closeSidebar() { elements.sidebar.classList.remove('open'); $('#sidebar-scrim').classList.remove('show'); }
function openSidebar() { elements.sidebar.classList.add('open'); $('#sidebar-scrim').classList.add('show'); }

async function fetchConfig() {
  try {
    const response = await fetch('/api/config');
    const config = await response.json();
    elements.model.textContent = config.model || 'AI assistant';
    if (config.configured) {
      elements.connection.className = 'connection-card ready';
      elements.connectionTitle.textContent = 'Ready to chat';
      elements.connectionSubtitle.textContent = `${config.provider} · ${config.model}`;
    } else {
      elements.connection.className = 'connection-card';
      elements.connectionTitle.textContent = 'Setup needed';
      elements.connectionSubtitle.textContent = 'Connect an AI provider';
    }
  } catch {
    elements.connection.className = 'connection-card error';
    elements.connectionTitle.textContent = 'Server unavailable';
    elements.connectionSubtitle.textContent = 'Check that the app is running';
  }
}
function showSetupHelp() {
  if (elements.connection.classList.contains('ready')) {
    showToast(`Connected to ${elements.connectionSubtitle.textContent}`);
  } else {
    showToast('Add OPENAI_API_KEY to .env and restart, or connect a local Ollama model. Setup steps are in README.md.');
  }
}

async function streamReply(chat) {
  const assistant = { role: 'assistant', content: '', pending: true };
  chat.messages.push(assistant);
  isStreaming = true;
  activeController = new AbortController();
  updateSendButton();
  renderMessages();
  try {
    const response = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: chat.messages.filter((message) => !message.pending).map(({ role, content }) => ({ role, content })) }),
      signal: activeController.signal,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || `Request failed (${response.status}).`);
    }
    if (!response.body) throw new Error('The server did not start a response stream.');
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/); buffer = events.pop() || '';
      for (const event of events) {
        const line = event.split(/\r?\n/).find((row) => row.startsWith('data:'));
        if (!line) continue;
        const raw = line.slice(5).trim(); if (!raw || raw === '[DONE]') continue;
        try {
          const data = JSON.parse(raw);
          if (data.error) throw new Error(data.error);
          if (data.text) { assistant.content += data.text; assistant.pending = false; renderMessages(); }
        } catch (error) { if (error instanceof SyntaxError) continue; throw error; }
      }
    }
    if (!assistant.content) assistant.content = 'I didn’t receive any text back. Please try again.';
    assistant.pending = false;
  } catch (error) {
    if (error.name === 'AbortError') {
      if (!assistant.content) chat.messages.pop();
    } else {
      chat.messages.pop();
      showInlineError(error.message);
    }
  } finally {
    isStreaming = false; activeController = null;
    const current = chats.find((item) => item.id === chat.id);
    if (current) { current.updatedAt = Date.now(); saveChats(); }
    if (activeId === chat.id) renderMessages();
    updateSendButton(); renderHistory();
  }
}
function showInlineError(message) {
  const notice = document.createElement('div'); notice.className = 'error-card';
  const title = document.createElement('strong'); title.textContent = 'Couldn’t get a response';
  const copy = document.createElement('span'); copy.textContent = message;
  notice.append(title, copy);
  const last = elements.messages.lastElementChild;
  (last?.querySelector('.message-body') || elements.messages).append(notice);
  $('#chat-viewport').scrollTop = $('#chat-viewport').scrollHeight;
}
async function submitMessage(text) {
  const value = text.trim();
  if (!value || isStreaming) return;
  let chat = activeChat();
  if (!chat) {
    chat = { id: makeId(), messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    chats.push(chat); activeId = chat.id;
  }
  chat.messages.push({ role: 'user', content: value });
  chat.updatedAt = Date.now();
  elements.input.value = ''; resizeInput();
  elements.welcome.hidden = true; elements.messages.hidden = false;
  saveChats(); renderHistory(); renderMessages();
  await streamReply(chat);
}
function stopGeneration() { activeController?.abort(); }
function regenerate() {
  const chat = activeChat();
  if (!chat || isStreaming) return;
  if (chat.messages.at(-1)?.role === 'assistant') chat.messages.pop();
  if (chat.messages.at(-1)?.role !== 'user') return;
  saveChats(); renderMessages(); streamReply(chat);
}
function updateSendButton() {
  if (isStreaming) {
    elements.send.classList.add('stop'); elements.send.setAttribute('aria-label', 'Stop generating'); elements.send.title = 'Stop generating';
    elements.send.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 8h8v8H8z"/></svg>';
  } else {
    elements.send.classList.remove('stop'); elements.send.setAttribute('aria-label', 'Send message'); elements.send.removeAttribute('title');
    elements.send.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 19V5m-7 7 7-7 7 7"/></svg>';
  }
}
function resizeInput() { elements.input.style.height = 'auto'; elements.input.style.height = `${Math.min(elements.input.scrollHeight, 180)}px`; }

elements.form.addEventListener('submit', (event) => { event.preventDefault(); if (isStreaming) stopGeneration(); else submitMessage(elements.input.value); });
elements.input.addEventListener('input', resizeInput);
elements.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (isStreaming) stopGeneration(); else elements.form.requestSubmit(); }
});
$('#new-chat').addEventListener('click', newChat); $('#new-chat-wide').addEventListener('click', newChat);
$('#connection-info').addEventListener('click', showSetupHelp); $('#about-button').addEventListener('click', showSetupHelp);
$('#mobile-menu').addEventListener('click', openSidebar); $('#sidebar-scrim').addEventListener('click', closeSidebar);
$('#share-button').addEventListener('click', async () => {
  const chat = activeChat();
  if (!chat) { showToast('Start a conversation before sharing.'); return; }
  const text = chat.messages.map((message) => `${message.role === 'user' ? 'You' : 'JoaquinGPT'}: ${message.content}`).join('\n\n');
  try { await navigator.clipboard.writeText(text); showToast('Conversation copied to clipboard'); }
  catch { showToast('Clipboard access is unavailable in this browser.'); }
});
document.querySelectorAll('.suggestion-card').forEach((button) => button.addEventListener('click', () => submitMessage(button.dataset.prompt)));
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); newChat(); }
  if (event.key === 'Escape') closeSidebar();
});
renderHistory(); fetchConfig();
