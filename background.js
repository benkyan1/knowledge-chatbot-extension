chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['knowledgeSources', 'chatHistory'], (result) => {
    const patch = {};
    if (!Array.isArray(result.knowledgeSources)) {
      patch.knowledgeSources = [];
    }
    if (!Array.isArray(result.chatHistory)) {
      patch.chatHistory = [];
    }
    if (Object.keys(patch).length) {
      chrome.storage.local.set(patch);
    }
  });
});

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'getSources') {
    chrome.storage.local.get(['knowledgeSources'], (result) => {
      sendResponse({ sources: result.knowledgeSources || [] });
    });
    return true;
  }
});
