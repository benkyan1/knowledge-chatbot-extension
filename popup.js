const DEFAULT_MODEL = 'mistralai/mistral-7b-instruct:free';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const CONTEXT_CHARS_PER_SOURCE = 2000;
const TAB_SNAPSHOT_MAX = 15000;

let currentSources = [];

document.addEventListener('DOMContentLoaded', () => {
  loadSourcesAndSettings();
  setupEventListeners();
});

function setupEventListeners() {
  document.getElementById('addSourceBtn').addEventListener('click', showAddSourceModal);
  document.getElementById('addTabBtn').addEventListener('click', addCurrentTabAsSource);
  document.getElementById('sendBtn').addEventListener('click', sendMessage);
  document.getElementById('userInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  document.getElementById('settingsBtn').addEventListener('click', openSettings);
  document.getElementById('saveSettingsBtn').addEventListener('click', saveSettings);
  document.getElementById('closeSettingsBtn').addEventListener('click', closeSettings);
  document.getElementById('settingsModal').addEventListener('click', (e) => {
    if (e.target.id === 'settingsModal') closeSettings();
  });
}

function normalizeSources(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return { url: item };
      if (item && typeof item.url === 'string') {
        return {
          url: item.url,
          cachedText: typeof item.cachedText === 'string' ? item.cachedText : undefined,
        };
      }
      return null;
    })
    .filter(Boolean);
}

function loadSourcesAndSettings() {
  chrome.storage.local.get(
    ['knowledgeSources', 'chatHistory', 'openRouterApiKey', 'openRouterModel'],
    (result) => {
      currentSources = normalizeSources(result.knowledgeSources);
      renderSourceList();
      if (result.chatHistory?.length) {
        renderChatHistory(result.chatHistory);
      }
      document.getElementById('apiKeyInput').value = result.openRouterApiKey || '';
      document.getElementById('modelInput').value = result.openRouterModel || '';
    }
  );
}

function persistSources() {
  chrome.storage.local.set({ knowledgeSources: currentSources });
}

function showAddSourceModal() {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-content">
      <h3>Add URL</h3>
      <label class="field-label" for="sourceUrl">Page URL</label>
      <input type="url" id="sourceUrl" placeholder="https://example.com/page" required>
      <div class="modal-actions">
        <button type="button" id="confirmAdd">Add</button>
        <button type="button" id="cancelAdd" class="btn-secondary">Cancel</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const cleanup = () => modal.remove();
  modal.querySelector('#confirmAdd').onclick = () => {
    const url = modal.querySelector('#sourceUrl').value.trim();
    if (url && isValidUrl(url)) {
      addSource({ url });
    }
    cleanup();
  };
  modal.querySelector('#cancelAdd').onclick = cleanup;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) cleanup();
  });
}

function isValidUrl(string) {
  try {
    const u = new URL(string);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function sourceKey(entry) {
  return entry.url + (entry.cachedText ? '\0snap' : '');
}

function addSource(entry) {
  const key = sourceKey(entry);
  if (currentSources.some((s) => sourceKey(s) === key)) return;
  currentSources.push(entry);
  persistSources();
  renderSourceList();
  addSystemMessage(`Added: ${entry.cachedText ? 'tab snapshot — ' : ''}${entry.url}`);
}

function removeSource(entry) {
  const key = sourceKey(entry);
  currentSources = currentSources.filter((s) => sourceKey(s) !== key);
  persistSources();
  renderSourceList();
}

async function addCurrentTabAsSource() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.id) {
    addSystemMessage('No active tab found.');
    return;
  }
  const u = tab.url || '';
  if (u.startsWith('chrome://') || u.startsWith('edge://') || u.startsWith('about:') || u.startsWith('chrome-extension://')) {
    addSystemMessage('Cannot capture this page type. Open a normal https page.');
    return;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        text: document.body ? document.body.innerText : '',
        href: location.href,
      }),
    });
    const frame = results[0]?.result;
    const text = (frame?.text || '').slice(0, TAB_SNAPSHOT_MAX).trim();
    const href = frame?.href || u;
    if (!text) {
      addSystemMessage('No text captured (try a simpler page or add URL instead).');
      return;
    }
    addSource({ url: href, cachedText: text });
  } catch (e) {
    addSystemMessage('Could not read tab: ' + (e.message || String(e)));
  }
}

function renderSourceList() {
  const sourceList = document.getElementById('sourceList');
  sourceList.innerHTML = '';

  currentSources.forEach((entry) => {
    const li = document.createElement('li');
    li.className = 'source-item';
    const label = entry.cachedText ? `${getDomainName(entry.url)} (snapshot)` : getDomainName(entry.url);

    const link = document.createElement('a');
    link.href = entry.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'source-url';
    link.title = entry.url;
    link.textContent = label;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-source';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => removeSource(entry));

    li.appendChild(link);
    li.appendChild(removeBtn);
    sourceList.appendChild(li);
  });
}

function getDomainName(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

async function sendMessage() {
  const input = document.getElementById('userInput');
  const message = input.value.trim();
  if (!message) return;

  const { openRouterApiKey } = await chrome.storage.local.get(['openRouterApiKey']);
  if (!openRouterApiKey) {
    addSystemMessage('Add your OpenRouter API key in settings (gear icon).');
    openSettings();
    return;
  }

  if (currentSources.length === 0) {
    addSystemMessage('Add at least one source (URL or This tab).');
    return;
  }

  addMessage(message, 'user');
  input.value = '';

  const sendBtn = document.getElementById('sendBtn');
  sendBtn.disabled = true;
  showLoading();

  try {
    const context = await fetchKnowledgeContext();
    if (!context.trim()) {
      addMessage(
        'No text was loaded from your sources (fetch failed or empty pages). Try "This tab" on a simple article, or another URL.',
        'assistant'
      );
      return;
    }
    const answer = await queryOpenRouter(message, context, openRouterApiKey);
    addMessage(answer, 'assistant');
  } catch (err) {
    addMessage('Error: ' + (err.message || String(err)), 'assistant');
  } finally {
    hideLoading();
    sendBtn.disabled = false;
  }
}

async function fetchKnowledgeContext() {
  let combined = '';

  for (const entry of currentSources) {
    if (entry.cachedText) {
      combined += entry.cachedText.slice(0, CONTEXT_CHARS_PER_SOURCE) + '\n\n';
      continue;
    }
    try {
      const response = await fetch(entry.url);
      const html = await response.text();
      const text = extractTextFromHTML(html);
      combined += text.slice(0, CONTEXT_CHARS_PER_SOURCE) + '\n\n';
    } catch {
      combined += `[Could not fetch ${entry.url}]\n\n`;
    }
  }

  return combined.trim();
}

function extractTextFromHTML(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
  const body = doc.body;
  if (!body) return '';
  return (body.innerText || body.textContent || '').replace(/\s+/g, ' ').trim();
}

async function queryOpenRouter(question, context, apiKey) {
  const stored = await chrome.storage.local.get(['openRouterModel']);
  const model = (stored.openRouterModel || '').trim() || DEFAULT_MODEL;

  const prompt =
    'You are a helpful assistant. Answer using ONLY the knowledge below. ' +
    'If the answer is not in the knowledge, say you cannot find it in the provided sources.\n\n' +
    'Knowledge:\n' +
    context +
    '\n\nQuestion: ' +
    question +
    '\n\nAnswer:';

  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 500,
    }),
  });

  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Bad response from API');
  }

  if (!response.ok) {
    const msg = data?.error?.message || data?.message || response.statusText || 'Request failed';
    throw new Error(msg);
  }

  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('No answer in API response');
  }
  return content.trim();
}

function addMessage(content, role) {
  const messagesDiv = document.getElementById('messages');
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message ' + role;
  messageDiv.innerHTML = '<div class="message-content">' + escapeHtml(content) + '</div>';
  messagesDiv.appendChild(messageDiv);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
  saveMessageToHistory(content, role);
}

function addSystemMessage(content) {
  const messagesDiv = document.getElementById('messages');
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message system';
  messageDiv.innerHTML = '<div class="message-content">' + escapeHtml(content) + '</div>';
  messagesDiv.appendChild(messageDiv);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

function showLoading() {
  const messagesDiv = document.getElementById('messages');
  const loadingDiv = document.createElement('div');
  loadingDiv.id = 'loadingIndicator';
  loadingDiv.className = 'message loading assistant';
  loadingDiv.innerHTML = '<div class="message-content">Thinking…</div>';
  messagesDiv.appendChild(loadingDiv);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

function hideLoading() {
  document.getElementById('loadingIndicator')?.remove();
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function saveMessageToHistory(content, role) {
  if (role === 'system') return;
  chrome.storage.local.get(['chatHistory'], (result) => {
    let history = result.chatHistory || [];
    history.push({ content, role, timestamp: Date.now() });
    if (history.length > 100) history = history.slice(-100);
    chrome.storage.local.set({ chatHistory: history });
  });
}

function renderChatHistory(history) {
  const messagesDiv = document.getElementById('messages');
  messagesDiv.innerHTML = '';
  history.forEach((msg) => {
    if (msg.role !== 'user' && msg.role !== 'assistant') return;
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message ' + msg.role;
    messageDiv.innerHTML = '<div class="message-content">' + escapeHtml(msg.content) + '</div>';
    messagesDiv.appendChild(messageDiv);
  });
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

function openSettings() {
  chrome.storage.local.get(['openRouterApiKey', 'openRouterModel'], (result) => {
    document.getElementById('apiKeyInput').value = result.openRouterApiKey || '';
    document.getElementById('modelInput').value = result.openRouterModel || '';
    document.getElementById('settingsModal').classList.remove('hidden');
    document.getElementById('apiKeyInput').focus();
  });
}

function closeSettings() {
  document.getElementById('settingsModal').classList.add('hidden');
}

function saveSettings() {
  const key = document.getElementById('apiKeyInput').value.trim();
  const model = document.getElementById('modelInput').value.trim();
  chrome.storage.local.set(
    {
      openRouterApiKey: key,
      openRouterModel: model,
    },
    () => closeSettings()
  );
}
