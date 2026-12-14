/* Hub-only SPA watcher: notify the extension when the route changes.
 *
 * The browser build gets a conversation-change signal from the extension
 * background; the Tauri bundle has no background worker, so the hub emits it
 * itself. The content script listens for `ai-cm-conversation-changed` and
 * resets its per-conversation state.
 *
 * ChatGPT keeps the previous conversation tree in the DOM while the new-chat
 * page is shown. Hide the extension widget on `/` so it doesn't display a
 * stale percentage from the previous chat.
 */
(function () {
  'use strict';
  var host = String(location.hostname || '');
  var isChatGpt = host.indexOf('chatgpt.com') !== -1 || host.indexOf('chat.openai.com') !== -1;
  var isGemini = host.indexOf('gemini.google.com') !== -1;
  if (!isChatGpt && !isGemini) return;
  // Hub-only flag for the Gemini loader: short chats stay visible, so the
  // loader's hide threshold is never met. Allow the overlay fallback.
  if (isGemini) window.__aiCmHubAllowVisibleScroll = true;
  if (!isChatGpt) return;
  if (window.__aiCmHubSpaWatch) return;
  window.__aiCmHubSpaWatch = true;

  var last = String(location.href || '');

  function isChatGptHome() {
    return String(location.pathname || '') === '/';
  }

  function syncWidget() {
    var widget = document.getElementById('ai-context-widget');
    if (!widget) return;
    if (isChatGptHome()) {
      if (widget.style.display !== 'none') {
        widget.setAttribute('data-hub-hidden', '1');
        widget.style.display = 'none';
      }
    } else if (widget.getAttribute('data-hub-hidden') === '1') {
      widget.style.display = '';
      widget.removeAttribute('data-hub-hidden');
    }
  }

  function check() {
    var now = String(location.href || '');
    if (now !== last) {
      last = now;
      try {
        window.dispatchEvent(new CustomEvent('ai-cm-conversation-changed', {
          detail: { source: 'hub-spa', href: now }
        }));
      } catch (e) { }
    }
    syncWidget();
  }

  window.addEventListener('popstate', check);
  window.addEventListener('hashchange', check);
  setInterval(check, 400);
})();
