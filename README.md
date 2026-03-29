


This is a Chrome extension (Manifest V3). Nothing runs on a server; everything happens in the browser plus one HTTPS call to OpenRouter when you send a chat message.
It  it turns your URLs or the current tab’s visible text into a short context block and sends that block + your question to OpenRouter’s chat API.

Popup UI (popup.html + popup.js + styles.css)
You add sources, type questions, and open settings. Chat and sources are stored in chrome.storage.local (persists on your machine).

Knowledge sources (two kinds)

+ URL — Stores { url } only. When you ask a question, the popup fetches that URL, strips HTML to plain text, and keeps up to ~2000 characters per source for context.
This tab — Runs chrome.scripting.executeScript on the active tab, reads document.body.innerText, and stores { url, cachedText } (capped at 15k chars). Later, context is taken from cached text, not a refetch.
Answering a question

Builds one big “Knowledge:” string from all sources (snapshots or fetched HTML).
If that string is empty, it stops and shows an error instead of calling the API.
Otherwise it POSTs to OpenRouter (/api/v1/chat/completions) with your stored API key, a model id (default mistralai/mistral-7b-instruct:free), and a single user message that embeds that knowledge + your question, with instructions to answer only from that text.
Background (background.js)
On install, it only initializes empty knowledgeSources / chatHistory if missing (so it does not wipe data on every update). The message listener is optional for future use.

Permissions (why they exist)

storage — save sources, key, chat history.
tabs + scripting + activeTab — find the active tab and inject the small script for This tab.
host_permissions — https://*/* so the popup can fetch your URLs; https://api.openrouter.ai/* for the API.

Knowledge Assistant — run locally (Chrome / Edge)
1. Open: chrome://extensions/  (or edge://extensions/)
2. Turn on "Developer mode"
3. Click "Load unpacked"
4. Select this folder: knowledge-chatbot-extension

5. Click the extension icon → gear → paste your OpenRouter API key → Save
   (Create a key at https://openrouter.ai — free tier is enough for demos.)

6. Add sources: "+ URL" or "This tab" (captures visible text on the current page)
7. Ask a question and Send

If icon.png is missing, from this folder in PowerShell run:
  [IO.File]::WriteAllBytes("$pwd\icon.png", [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEgwJ/l9Q9WQAAAABJRU5ErkJggg=='))

Or: node setup-icons.js  (if Node.js is installed)
