# Gemini partial base and badge — 2026-12-14

Проверка настроек hub на длинном Gemini-чате нашла расхождение badge:
веб-версия показывала **38.8 % / 48 499 токенов**, hub при первом SPA-входе —
**3.2 % / 4 140 токенов**.

## Что выяснилось

- Первый вход в чат из сайдбара даёт частичную сетевую базу:
  20 сообщений / 6 154 символа / 4 140 токенов.
- Reload иногда показывает промежуточную **10 сообщений / 50 059 символов**,
  затем снова 20 / 6 154; полное холодное состояние — **101 сообщение /
  142 440 символов / 31.6 %**.
- Лог загрузчика: `visible-scroll-skipped reason=not-hidden` ×30 →
  `done reason=not-hidden-wait-cap msgs=66 pendingCursor=1`; позже
  `data-complete` / `base-complete-stall`. Маленькая сетевая база
  перезаписывала более крупную базу загрузчика.
- Причина: порог скрытия загрузчика (`LOADER_HIDE_MIN_H = 8000`) не
  достигается на чате высотой ~6 832 px, а видимый scroll пропускается;
  загрузчик ждёт 30 итераций и останавливается на частичной базе.

## Что исправлено

- **Hub-only флаг** `window.__aiCmHubAllowVisibleScroll` выставляется в
  `hub/spa-watch.js` на Gemini. Загрузчик после 3 ожиданий принудительно
  поднимает overlay и использует штатный fallback real scroll; это догружает
  старшие ходы.
- **Индикатор частичной базы** в верхней панели: Gemini < 10 000 токенов →
  `…`; 10 000–30 000 → `~12.0 %` / `~15.7 %`; ≥ 30 000 — обычный процент.
  При `loaded=false` панель тоже показывает `…`, а не старое значение.
- **Монотонный guard в extension** (`core/content.ts`): для того же Gemini-чата
  входящий сетевой снимок, который меньше текущей базы более чем в 1.5×,
  игнорируется. Больший снимок (полная история) по-прежнему принимается.
- Автоматический reload-триггер тестировался, но **убран**: после него
  результат ухудшался (15.7 % → 12.0 %). Reload остаётся ручным (⟳).

## Проверено

- SPA-вход теперь: `…` → `~12.0 %` (36 сообщений / 48 671 символ /
  15 397 токенов) или `~15.7 %` (51 / 66 396 / 20 082) вместо `3.2 %`.
- Лог загрузчика показывает `fallback-real-scroll` и рост базы; остаётся
  `base-complete-stall` / `pendingCursor=1`.
- Полное холодное состояние 101 / 142 440 / 31.6 % воспроизводилось; веб —
  38.8 % / 48 499.
- `cargo test --lib` — 6 passed. `npm run check`, `npm run models:check`,
  `npm run health` — OK. Extension Jest: 353 suites / 5 264 passed /
  7 skipped.
- Панель настроек не затронута.

## Timeboxed full-history (2026-12-14)

- Загрузчик доходит до 66 ходов; условие `base-complete-stall`
  (`historyFullByQuiet && reachedStart`) срабатывает **без проверки
  `pendingCursor`**. Если убрать только это условие, загрузчик уходит в
  `stall-retry` 1..90 на том же stale-курсоре без роста — это не фикс.
- В localStorage лежит **раздутый пол** `66 / 541 094`
  (`ai-cm-gemini-floor-g3-<conv>`) от прошлой сборки. Если поставить чистый
  пол `101 / 142 440`, пагинация доходит до **113 ходов / 153 142 символа /
  43 277 токенов / 33.8 %** — это достижимая чистая полная база; веб —
  38.8 % / 48 499.
- При 113 ходах `baseComplete` остаётся `false`, поэтому `saveFloor` не
  заменяет stale-пол 66 на чистый 113; полная база не сохраняется.
- Вывод: первичная причина — **порча floor HWM + stale pending cursor**, а
  `base-complete-stall` — страховка, а не корень. Следующий фикс — repair/
  validation пола: детект раздутого пола, разрешённый чистый rebuild и
  сохранение чистого 113 / 153K, а не снятие stall-guard.
- exact/BYOK в браузере ещё не проверен; остаток 33.8 % против 38.8 % может
  быть exact vs heuristic (43 277 vs 48 499 токенов).
- Код из этого timebox **не оставлен**: stall-guard не менялся, деревья на
  `2dd5d3e` (hub) / `7b7394e` (main).

## Floor repair (2026-12-14)

- Расширение, коммит `64037ff`: `floorContradictionVerdict` (противоречие —
  `baseCount` строго больше `floorCount` и `baseLen` меньше половины
  `effectiveLen`) + отдельная точка записи `writeRepairedFloor`. Ingest
  заменяет запись текущей базой до `resolveFloor`; оракул не подтверждает
  полноту по такому полу (`floor-confirm`, `loader-stable-stop`). Stall-guard,
  `saveFloor`/HWM и self-heal не менялись. ADR:
  `ai-context-monitor-clean/docs/decisions/2026-12-14-gemini-floor-repair.md`.
- Hub-бандл синхронизирован с runtime расширения (`gemini-intercept-logic`,
  `gemini-ingest/oracle/intercept`); hub-only флаг
  `__aiCmHubAllowVisibleScroll` в загрузчике сохранён. `npm run check`,
  `models:check`, `health`, `cargo test --lib` — OK.
- **Живой прогон** (debug hub, копия login-профиля, без чтения текста):
  длинный чат `198…`. Первый прогон floor-repair: пол `60 / 431 586`;
  пагинация дошла до `60 / 431 586`, `early-stop reason=clean-end-unscrollable`,
  `oracle=clean-end-stable`, затем состояние упало до `20 / 13 424` с
  `baseComplete=true` — бейдж **5.0 %** против веб-38.8 %. Вердикт не сработал:
  count базы равен count пола.
- **Корень найден** (см. ниже, parser preserve): база была assistant-only из-за
  затёртого парсера, а не из-за пола. После фикса floor-repair сработал:
  `60 / 431 586` → `80 / 81 731` → `120 / 123 068`.

## Parser preserve (2026-12-14)

- Расширение, коммит `7796417`: `core/content.ts` больше не затирает полный
  MAIN-парсер `GeminiBatchexecuteParser` двухполевой заглушкой. Выбор —
  `utils/gemini-parser-api.ts::pickGeminiParserApi`: в ISOLATED-мире
  расширения остаётся stub, в single-world hub сохраняется полный API.
  ADR: `ai-context-monitor-clean/docs/decisions/2026-12-14-gemini-hub-parser-preserve.md`.
- **Что было:** `content.js` выполнялся после `utils/gemini-batchexecute-parser.js`
  в одном MAIN-мире и оставлял только `PARSER_VERSION`/`sanitizeGeminiText`.
  `gemini-ingest` не находил `splitTurnMessages` → fallback `collectContent` →
  60 assistant-only сообщений / 431 586 символов, без user-ходов. Content
  подменял базу DOM (20 ходов), но `baseComplete=true` от сети оставался —
  отсюда 5.0 % и откат после `vf5`.
- **После фикса:** база **120 / 122 908**, роли **60 user + 60 assistant**,
  badge **29.9 %** (верхняя панель `29.9%`/`ok`), floor `120 / 123 068`.
  Reload — `done reason=data-complete`, `pendingCursor=0`, те же 120/123K;
  откат после `vf5` не воспроизводится. `content.js` 405 048 / 412 000 B,
  Jest 355 / 5 287 / 7 skipped.
- **Паритет с браузером:** на `e292…` hub и браузер стабильно **37.9 %**;
  бейдж плавал 38.9 → 37.9 → 38.8, причина — `badge-unfreeze` рисовал
  замороженный pre-freeze снимок (49 641 / 38.8 %) вместо текущей базы
  (48 466 / 37.9 %). Исправлено в расширении: на разморозке `processAndSend()`
  пересчитывает по текущей базе; live после reload — 37.9 % / 48 466.
  Проверка ключа: `[byok] exactCount=false, key=(пусто)` — ключа и exact нет.
  На `198…` браузер 30.8 % / 39 460 против hub 29.9 % / 38 284: два
  tape-гарда (`skip reason=base-complete`, `restored-overridden-by-net`)
  добавлены, но 16 restored-only ходов (9 283 символа) остались из ленты,
  их длинный текст даёт +2 880; нужна инвалидация/перезапрос ленты. См.
  `ai-context-monitor-clean/docs/BADGE-FLOAT-2026-12-14.md`.

## Остаётся

- Полные 101 сообщения / 31.6 % не гарантированы при первом входе: загрузчик
  может остановиться на 36–51 сообщении с `pendingCursor`/`base-complete-stall`.
  Ручной reload/холодный старт может дать 101.
- Остаточный разрыв 12–15.7 % против веб-38.8 %: у веба может быть больше
  базы и/или exact/BYOK-подсчёт; не закрыто.
- `~` показывается только в верхней панели; in-page виджет показывает сырой
  процент.
- Автообновления нет; шаги usability 3–8 (лимит, пороги, виджет, тариф,
  персистентность) приостановлены.
