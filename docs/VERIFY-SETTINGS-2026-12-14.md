# Проверка панели настроек hub — 2026-12-14

Повторная end-to-end проверка панели, добавленной в `e3e8c47` / `cf7f028`.
Цель — подтвердить заявленное поведение без API-ключей и без входа на реальные
сайты. Логины не использовались, текст чатов не читался: контент — локальные
заглушки.

## Метод

- Debug-сборка `cargo build`, exe скопирован в `C:\Temp\hub-settings-smoke\run`
  (запуск из `target\debug` не проверялся; копия обходит известный
  `0x800700AA`).
- Четыре заглушки на `127.0.0.1:8781–8784` через `AI_CM_HUB_URL_*`.
- Профиль `C:\Temp\hub-settings-smoke\profile`, `AI_CM_HUB_PROFILE_DIR`.
- CDP: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`,
  управление `browser-mediators\cdp-eval.mjs`.
- Окно настроек открывалось кликом по ⚙ в верхней панели, не вызовом команды.

## Результаты

| Проверка | Результат |
|---|---|
| Окно | `settings.html`, 640×860, заголовок `AI Context Hub - Settings` |
| Форма по умолчанию | Auto ×4, limit пусто, 50/80, виджет вкл, plan `auto` |
| Опции моделей | 19 / 19 / 10 / 6 (ChatGPT / Claude / Gemini / DeepSeek) |
| Невалидный лимит `101` | «Context limit must be 1–100 or empty.», файл не создан |
| Зоны `85/55` и `55/56` | «Badge zones must be 1–100, with critical at least 2 points higher.» |
| Save | `settings.json`, 274 B, атомарная запись tmp+rename, `version: 1` |
| Содержимое файла | только `version`, `models`, `limitPct`, `warnPct`, `criticalPct`, `showWidget`, `geminiPlan` |
| Сохранённые значения | `gpt-6` / `claude-sonnet-5-5` / `gemini-3.6-flash` / `deepseek-v4.1-flash`, limit 90, зоны 55/85, виджет off, plan `ai-plus` |
| ChatGPT origin | `ai_cm_selectedModel=gpt-6`, `customLimit=90`, `ai_cm_safe_pct_chatgpt=90`, `showWidget=false`, `aiCmProactiveThresholds=[55,70,85]`, `aiCmGeminiPlan=ai-plus` |
| Hub-only hook | `__aiCmHubNotifyStorage`: `sync` — 5 ключей, `local` — `aiCmProactiveThresholds` |
| Виджет | `showWidget=false` убирает `#ai-context-widget`; `true` пересоздаёт |
| Ленивая вкладка | Claude при первом открытии получил свой `claude-sonnet-5-5` и `safe_pct_claude=90` |
| Reload | затёртые вручную `selectedModel=auto` и `thresholds=[]` восстановлены из настроек |
| Badge-зоны (end-to-end) | 54 % → `ok`, 55 % и 60 % → `warn`, 85 % и 90 % → `danger` (класс `pct` и точка вкладки) |
| Live-обновление | plan `ai-pro` применился к уже открытым ChatGPT и Claude без reload |
| Рестарт | окно снова показывает 90 / 55 / 85 / off / `ai-plus`; страница получает те же ключи |
| Close | закрывает окно; `Defaults` меняет только форму, файл не трогает |
| Remote-страница | `window.__TAURI__` присутствует, но `hub_get_state` → «not allowed. Plugin not found»; командный доступ закрыт |

Гейты: `cargo test --lib` — 6 passed; `npm run check`, `npm run models:check`
(61 запись) — OK.

## Замечания

- `npm run check` перезаписывает `ai-context-monitor/pake-bundle.hub.js` с LF,
  а в репозитории файл хранится с CRLF. `git diff` пуст, но `git status`
  показывает файл изменённым; перед коммитом помогает
  `git checkout -- ai-context-monitor/pake-bundle.hub.js`. Это шум
  генератора, не дрейф содержимого; `.gitattributes` без renormalize не
  исправляет ситуацию, поэтому файл не добавлялся.
- Заглушки не воспроизводят платформенные адаптеры: точность badge, Gemini
  partial base и поведение на реальных SPA здесь не проверялись. Живое
  переключение виджета на реальном Gemini подтверждено ранее (см.
  `SETTINGS-2026-12-14.md`).
- Usability шаги 3–8 позже пройдены на реальном Gemini-чате 2026-12-14 (после
  закрытия Gemini full history/parity); см.
  `docs/USABILITY-SETTINGS-2026-12-14.md`.

**Вывод:** панель соответствует заявленному набору, сохраняет значения
локально, применяет их к открытым и ленивым вкладкам и переживает рестарт.
Блокеров в панели нет.
