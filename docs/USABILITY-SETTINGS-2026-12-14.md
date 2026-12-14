# Usability панели настроек hub — 2026-12-14 (шаги 1–8)

Этап A из handoff: пройдены шаги 3–8 сценария панели настроек на реальном
Gemini-чате, исправлены найденные UX-дефекты. Функциональных дефектов
применения настроек не найдено.

Шаги 1–2 были пройдены в предыдущем частичном прогоне: ⚙ замечена сразу,
окно настроек открылось и поля понятны; выбор `Gemini 3.1 Pro` сохранился,
название модели в виджете изменилось без reload, badge не изменился при
одинаковом пределе 128 000 (отсюда UX-правка подсказки о модели ниже).
Шаги 3–8 пройдены в этом прогоне.

Проверка только по метаданным: путь и домен, `#ai-context-widget` (текст,
цвет кольца и aria/tooltip), `AiCmState`/`lastWidgetData`, ключи `ai_cm_*` в
`localStorage`, `settings.json`, форма и статус окна настроек. Текст чатов не
читался, скриншоты аккаунта и чата не делались; обновлён только скриншот
самого окна настроек (`docs/settings-panel.png`).

## Метод

- Debug-сборка `cargo build`; exe скопирован в
  `C:\Temp\hub-usability-2026-12-14\run`, профиль —
  `C:\Temp\hub-usability-2026-12-14\profile` (копия
  `C:\Temp\ai-context-hub-login-2026-12-13`; логины не вводились, CAPTCHA/2FA
  не потребовались).
- `AI_CM_HUB_PROFILE_DIR`, `AI_CM_HUB_ACTIVE=gemini`,
  `AI_CM_HUB_URL_GEMINI=https://gemini.google.com/app/e292103e4b521dae`,
  CDP `9334`.
- Окно настроек открывалось кликом по ⚙ в верхней панели. Сохранение — кнопкой
  `Save` в форме; ошибки проверялись на этой же форме.
- Исходный чат: `3.6 Flash Расширенная` (Auto), 48 532 токена, лимит 128 000,
  окно модели 1 048 576, **37.9 %**, план Auto (`plan-unknown`,
  `account-limit-unknown`), кольцо зелёное.

## Результаты шагов 3–8

| Шаг | Проверка | Результат |
|---|---|---|
| 3 | Лимит `90`, Save | `effectiveLimit=128 000`, `displayLimit=115 200`, badge и верхняя панель **42.1 %** без reload; в `localStorage` `customLimit=90`, `safe_pct_gemini=90` |
| 3 | Лимит пусто (Auto), Save | снова 37.9 %, лимит 128 000, `customLimit`/`safe_pct_gemini` = `null` |
| 4 | Зоны 55/85, Save | `aiCmProactiveThresholds=[55,70,85]`, `aiCmRingBounds()=[55,85]`; кольцо и верхний badge используют одни границы |
| 4 | Лимит 70 / 69 / 60 / 45 / 44 / 40 | 54.2 % → `ok`/зелёный; 55.0 % и 63.2 % → `warn`/жёлтый; 84.3 % → `warn`/жёлтый; 86.2 % и 94.8 % → `danger`/красный |
| 4 | Смена зон при 55.0 % без reload | warning 56 → кольцо зелёное, badge `ok`; warning 55 → кольцо жёлтое, badge `warn` |
| 5 | `showWidget=false`, Save | `#ai-context-widget` удалён, `widgetDesired=false`; верхняя панель остаётся **55 %** (`warn`, точка `warn`) |
| 5 | `showWidget=true`, Save | виджет пересоздан: **55.0 %**, жёлтое кольцо, границы `[55,85]` сохранены |
| 6 | Тариф Gemini (лимит Auto, модель Auto) | `free` → account/display 32 768, **148.1 %** (`danger`, полное красное кольцо), tooltip «Предел: Авто = 32 768 ток»; `ai-plus` → 128 000, **37.9 %**; `ai-pro` → 1 048 576, **4.6 %**; `ultra` → 1 048 576, **4.6 %**; `auto` → снова 128 000, **37.9 %**, предупреждения `plan-unknown`, `account-limit-unknown`. Окно модели во всех случаях 1 048 576 |
| 6 | `free` + лимит 90 | `effective=32 768`, `displayLimit=29 491`, **164.6 %** — лимит применяется к тарифному пределу |
| 6 | Модель Gemini `gemini-3.6-flash` | tooltip «Модель: Gemini 3.6 Flash», `modelName=Gemini 3.6 Flash`, 37.9 % не изменился (у моделей одинаковый эффективный предел 128 000); `selectedModel=gemini-3.6-flash` |
| 7 | Сохранение профиля | модели `gpt-6` / `claude-sonnet-5-5` / `gemini-3.6-flash` / `deepseek-v4.1-flash`, лимит 69, зоны 55/85, виджет off, план `ai-plus`; `settings.json` — 7 полей, без секретов |
| 7 | Рестарт hub с тем же профилем | форма показывает все сохранённые значения; Gemini: виджет скрыт, **55 %** (`warn`), лимит 88 320, план `ai-plus`, модель `Gemini 3.6 Flash`, границы `[55,85]`; ключи `ai_cm_*` на месте |
| 7 | Reload с затёртыми `localStorage`-ключами | после reload ключи восстановлены из `settings.json`, модель `Gemini 3.6 Flash`, план `ai-plus`, лимит 88 320, пороги `[55,70,85]`, виджет снова виден; badge вернулся к ~54.9 % (обычный дрейф 48 532 → 48 510 токенов при перезагрузке chat) |
| 6 | Реальные ChatGPT / Claude / DeepSeek | открылись без ошибок входа (`chatgpt.com/`, `claude.ai/new`, `chat.deepseek.com/`), новые чаты ожидаемо `—`; каждому origin доставлены свой model id, `customLimit=69`, `safe_pct_<site>=69`, `showWidget=false`, `aiCmGeminiPlan=ai-plus`, `aiCmProactiveThresholds=[55,70,85]`; после `Defaults` + Save все три живых webview обновились до `auto`/`null`/`true`/`[50,65,80]` без reload |
| 7 | Валидация и `Defaults` | лимит 101, зоны 85/55, 55/56, пустой warning — ошибки в статусе, `settings.json` не изменился; `Defaults` меняет только форму (файл прежний), Save записывает дефолты; Gemini возвращается к 37.9 %, границы `[50,80]` |
| 6 | Закрытие/повторное открытие ⚙ | `Close` закрывает окно; повторный клик открывает одно окно с сохранёнными значениями |
| — | Доступ remote-страницы | на Gemini `__TAURI__` есть, но `hub_get_settings` и `hub_get_state` → `not allowed. Plugin not found` |

## Найдено и исправлено

Функциональных дефектов в сохранении, применении и персистентности настроек
на реальном Gemini не обнаружено. Исправлены два UX-дефекта, найденные при
проверке:

1. **Неточные/неполные подсказки в панели** (`ui/settings.html`):
   - модель: непонятно, что смена модели может не менять badge; добавлено
     «if both models share the same limit, the badge percentage stays the same»;
   - лимит: было «Percent of the model window / Empty = the full window», хотя
     процент считается от автоматического предела (у Gemini по умолчанию
     128K, тариф может менять его); поле переименовано в «Percent of the
     automatic limit», подсказка исправлена;
   - зоны: указано, что те же границы красят и верхний badge, и кольцо;
   - тариф Gemini: перечислены реальные пределы Free 32K / AI Plus 128K /
     AI Pro и Ultra 1M и поведение Auto.
2. **Окно настроек 640×860 прокручивалось** (`scrollHeight` 922 px):
   уплотнены отступы карточек; теперь `scrollHeight=860`, `scrollWidth=640`,
   нижняя строка privacy видна без прокрутки. Скриншот
   `docs/settings-panel.png` обновлён (640×860, только настройки).

## Приватность и секреты

- `settings.json` содержит ровно `version`, `models`, `limitPct`, `warnPct`,
  `criticalPct`, `showWidget`, `geminiPlan`; поиск по `api_key/secret/cookie/
  password/bearer/token` — совпадений нет.
- В `localStorage` четырёх origin имена ключей `ai_cm_*` проверены на
  секретоподобные шаблоны (`api-key`, `secret`, `token-key`, `cookie`,
  `password`, `bearer`, `byok`, `session`) — совпадений нет; записываются
  только ключи настроек (`selectedModel`, `customLimit`, `showWidget`,
  `aiCmGeminiPlan`, `ai_cm_safe_pct_<site>`, `aiCmProactiveThresholds`).
- Временный профиль-копия и тестовые файлы после проверки удалены.

## Гейты

- `npm run check`, `npm run models:check` (61 запись) — OK.
- `npm run health` — PASS (bundle, маркеры, content.js, binary up to date;
  единственный WARN — дефолтный профиль без cookies, ожидаемо).
- `cargo test --lib` — 6 passed; `cargo fmt --check` — OK.

## Ограничения

- ChatGPT, Claude и DeepSeek проверены на реальных новых чатах (загрузка,
  доставка ключей, live-обновление настроек); реальные диалоги на этих трёх
  сайтах в этом прогоне не открывались. Полная живая проверка badge/кольца/
  виджета выполнена на Gemini; stub-origin проверка всех четырёх origin была
  выполнена ранее (`docs/VERIFY-SETTINGS-2026-12-14.md`).
- Сессия login-профиля была активна; истечение сессии/повторный CAPTCHA/2FA
  не воспроизводились и при необходимости требуют ручного входа.
- Hub остаётся на эвристике токенов Gemini (решение A), без API-ключа.
- Автообновление, MSI и подпись — отдельный этап B, не затрагивались.

**Вывод:** шаги 1–8 сценария настроек пройдены; панель применяет лимит, зоны,
виджет, тариф и модель на реальном Gemini без reload, переживает reload и
рестарт, не пишет секреты и не ломает остальные три сайта. Блокеров нет.
