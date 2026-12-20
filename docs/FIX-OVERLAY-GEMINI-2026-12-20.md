# Исправление overlay настроек: Gemini и лишний бейдж — 2026-12-20

Статус: **исправлено и проверено на реальной публичной странице Gemini
(без логина) и на локальных заглушках с CSP/Trusted Types.**

## 1. Лишний бейдж с прочерком при первом открытии настроек

Причина: `HUB_BUNDLE` подключается как `initialization_script` WebView2, а он
выполняется **во всех фреймах**, включая `srcdoc`-iframe overlay настроек.
Внутри iframe повторно запускались `content.js` и `pake-settings`; content.js
создавал второй виджет с «—» в правом нижнем углу iframe. При повторном
открытии он не появлялся из-за состояния/инициализации виджета.

Исправление (`src-tauri/src/lib.rs`, `add_site_webview`): бандл оборачивается
в IIFE с проверкой верхнего фрейма:

```js
(function () {
  if (window.top !== window) return;
  /* HUB_BUNDLE */
})();
```

Теперь в site-фреймах (iframe overlay) выполняется только встроенный в
`srcdoc` polyfill + `options.js`. Соответствует расширению, где content script
работает только в top frame (`all_frames` не задан).

## 2. «Настройки и экспорт» на Gemini ничего не делал

Причина: Gemini отдаёт `Content-Security-Policy: require-trusted-types-for
'script'` (без allowlist `trusted-types`). Присваивание строки в
`iframe.srcdoc` бросало `TypeError: This document requires 'TrustedHTML'
assignment` до добавления overlay в DOM, поэтому клик визуально ничего не
делал.

Исправление (`tools/build-hub-bundle.mjs`, `pake-settings`):

- добавлен `toTrustedHtml(html)`: при наличии `window.trustedTypes` создаётся
  pass-through политика `ai-context-hub-options` (`createHTML: value => value`),
  и в `frame.srcdoc` передаётся `TrustedHTML`; без Trusted Types возвращается
  обычная строка;
- существующее копирование CSP nonce (`getCspNonce`/`applyCspNonce`) остаётся:
  на Gemini `script.nonce` доступен как свойство (атрибут скрыт), 18 скриптов
  с nonce; inline-скрипты options получают этот nonce.

## Проверка

- `npm run check`, `cargo fmt --check`, `cargo test --lib` (14 passed),
  `cargo build` — OK.
- Локальный стенд с точной копией Gemini CSP: `require-trusted-types-for
  'script'` без allowlist + `script-src 'nonce-…' 'strict-dynamic'`.
  - `window.__aiCmOpenOptions('export')` без исключения; overlay открывается;
  - iframe загружает `AI Context Monitor` (MD/JSON/TXT, `advanced-section`
    открыт, `export-pdf` и `auto-export-section` скрыты);
  - в iframe нет `__aiCmOpenOptions`, `__aiCmPackReplay` и
    `#ai-context-widget` (бандл там больше не выполняется);
  - мост `chrome.runtime.sendMessage({type:'GET_STATS'})` из iframe вернул
    `{data:null}`;
  - кнопка «⚙ Настройки и экспорт» в `#ai-widget-panel` открывает overlay;
    повторное открытие создаёт ровно один overlay и не даёт лишнего виджета.
- Реальная публичная страница `https://gemini.google.com/app` (временный
  профиль, без логина, CDP 9333):
  - `hasOpen: function`, клик по «⚙ Настройки и экспорт» открывает overlay;
  - iframe: title `AI Context Monitor`, `export-md/json/txt` на месте,
    `advanced-section` открыт, `export-pdf`/`auto-export-section` скрыты,
    `#ai-context-widget` в iframe отсутствует; в родителе ровно один виджет;
  - Trusted Types политика сработала, ошибок нет.
- Обычная заглушка без CSP/Trusted Types (`127.0.0.1:8781–8784`) и
  `hub_open_extension_options` из hubbar — overlay открывается, мост работает.
- Временные профили/стенды и процессы удалены.

## Границы

- Проверена публичная страница Gemini без входа; на залогиненном чате с
  историей ручной экспорт из overlay не выполнялся (только UI/мост).

## Публикация v0.1.4 (2026-12-20)

- Исправления вошли в **v0.1.4**: коммит `b7cddc7`, bump `3b5f483` (тег
  `v0.1.4` → `3b5f483`).
- Собран подписанный установщик с production-ключом:
  `AI Context Hub_0.1.4_x64-setup.exe` — 2 213 328 B, SHA-256
  `AE12FF8B1166F1A144087ABD3EC49858CBC444D861F8C2DF71098170E0E90B97`;
  `.sig` 444 B (`version:0.1.4`, key id `09D0D3145E5E52B3`, подписи valid);
  `latest.json` 1 506 B.
- GitHub Release `v0.1.4` (latest) с установщиком и `latest.json`; живой
  endpoint HTTP 200, version `0.1.4`, подпись совпала с `.sig`, скачанный exe
  совпал по размеру и SHA-256.
- Живая dry-run проверка обновления 0.1.3 → 0.1.4 пройдена (см.
  [VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md));
  реальная установка 0.1.4 через updater не выполнялась.
