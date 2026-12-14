# Проверка автообновления hub — 2026-12-14

Локальная проверка этапа B без публикации, без входа на реальные сайты и без
изменения релизных приложений. Использовались только временный профиль,
локальные заглушки и временный тестовый ключ (удалён после теста).

## Окружение и сборка

- `rustc 1.100.0`, `cargo 1.100.0`, `node v24.18.0`, `npm 12.2.0`,
  Tauri CLI `2.12.6`, `tauri 2.12.7`, `tauri-plugin-updater 2.14.1`.
- NSIS: `C:\Users\oleg\AppData\Local\tauri\NSIS\makensis.exe`.
- Временный ключ: `npx tauri signer generate --ci -w
  C:\Temp\ai-context-hub-updater-test\dev.key` (без пароля; приватный ключ не
  печатался; после теста каталог удалён).
- Тестовый артефакт 0.1.1:
  `npx tauri build --config src-tauri/tauri.updater-test.conf.json
  --config C:\Temp\ai-context-hub-updater-test\version-0.1.1.json`
  (`{"version":"0.1.1"}` + signing env).
  - `AI Context Hub_0.1.1_x64-setup.exe` — **2 136 886 B**;
  - `.sig` — **444 символа**, trusted comment содержит
    `version:0.1.1` (`timestamp:1797271065  file:AI Context Hub_0.1.1_x64-setup.exe  version:0.1.1`).
- Основной конфиг без overlay: `npx tauri build` (с signing env) —
  `AI Context Hub_0.1.0_x64-setup.exe` **2 136 393 B** + `.sig` 444 символа.
  Подтверждает, что production-конфиг (HTTPS-заглушка, без dangerous-флагов)
  проходит валидацию и собирает NSIS + updater-артефакт.
- Baseline 0.1.0 для проверки обновления:
  `npx tauri build --no-bundle --config src-tauri/tauri.updater-test.conf.json`
  → exe скопирован в `C:\Temp\ai-context-hub-updater-test\run\` и запущен
  оттуда (профиль `C:\Temp\...\profile`, `AI_CM_HUB_ACTIVE=deepseek`,
  `AI_CM_HUB_URL_DEEPSEEK=http://127.0.0.1:8781/`,
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9335`).
- Канал: Node-сервер `127.0.0.1:8790` (`latest.json` + установщик),
  заглушка сайта `127.0.0.1:8781` (widget `12%`), лог запросов сервера.
  Манифест собран `tools/make-latest-json.mjs` с `--allow-local-http`,
  `--version 0.1.1`, `--pub-date 2026-12-14T20:00:00Z`.
- Проверка инструмента манифеста: `http://example.com/x.exe` без
  `--allow-local-http` отклонён (`exit 1`, «update URL must use https://»).

## Результаты

| Проверка | Результат |
|---|---|
| `latest.json` (валидный) | 0.1.1, платформы `windows-x86_64-nsis` и `windows-x86_64`, URL `http://127.0.0.1:8790/AI%20Context%20Hub_0.1.1_x64-setup.exe` |
| Автопроверка при старте baseline 0.1.0 | через ~2.5 с chip: `Update v0.1.1`, класс `update-chip available`, title «Click to install update v0.1.1»; badge `12%` |
| Сервер канала | `GET /latest.json 200 bytes=1308` (затем 1308/1307 в зависимости от версии манифеста) |
| Dry-run загрузка (`hub_download_install_update {dryRun:true}`) | `{version:"0.1.1", bytes:2136886, signatureVerified:true, installed:false, dryRun:true}`; 8 событий `hub-update-progress`: первое `{downloaded:7999, percent:0, total:2136886}`, последнее `{downloaded:2136886, percent:100, phase:"installing", version:"0.1.1"}`; в логе сервера `GET ...setup.exe 200 bytes=2136886` |
| Remote-страница (`127.0.0.1:8781`) | `window.__TAURI__` есть, но `invoke('hub_check_update')` → `Command hub_check_update not allowed by ACL` |
| Подмена 1 байта установщика | `update download failed: The signature verification failed` |
| Подмена версии в манифесте: 0.1.2 + подпись 0.1.1 | check вернул `available:true, version:"0.1.2"`, dry-run отклонён: «The update was signed for version 0.1.1 but the update endpoint announced version 0.1.2. The endpoint response may have been tampered with to force installing a different release.» |
| Манифест с версией 0.1.0 (не новее) | `{currentVersion:"0.1.0", available:false, version:null, notes:null, publishedAt:null}` |
| Офлайн (сервер остановлен, панель перезагружена) | автопроверка молчаливая: chip скрыт, badge `12%`; ручной клик → `Update failed`, класс `update-chip error`, title `update check failed: error sending request for url (http://127.0.0.1:8790/latest.json)`; `hub_get_state` отвечает, `deepseek.pct=12%` |
| Восстановление после офлайна | после запуска сервера клик по `⤓` → `Update v0.1.1` (`available`) |
| Подтверждение установки | клик по chip при `available` → `Install v0.1.1?`, класс `confirm`; загрузка не началась; через 10 с автоматически вернулось `Update v0.1.1` |
| Полная установка из UI (два клика) | после подтверждения приложение вышло (CDP `ECONNREFUSED`); инсталлятор с `/P /UPDATE /R /ARGS /NS /D=C:\Temp\hub-updater-install-test` установил 0.1.1 в `C:\Temp\hub-updater-install-test` |
| Установленные файлы | `ai-context-hub.exe` 6 522 368 B (`ProductVersion 0.1.1`, `FileVersion 0.1.1`, `ProductName AI Context Hub`), `uninstall.exe` 79 478 B |
| Ярлыки | не созданы (`/NS`); проверены Desktop и Start Menu |
| Реестр установки | `HKCU\...\Uninstall\AI Context Hub`: `DisplayName AI Context Hub`, `DisplayVersion 0.1.1`, `InstallLocation "C:\Temp\hub-updater-install-test"` |
| Перезапуск после установки | процесс `C:\Temp\hub-updater-install-test\ai-context-hub.exe` (PID сменился), CDP на 9335 поднялся, stub `http://127.0.0.1:8781/` загружен, badge `12%`; `hub_check_update` → `{currentVersion:"0.1.1", available:false}`; ручной клик → `Up to date`, класс `ok` |
| Удаление тестовой установки | тестовый процесс остановлен, `uninstall.exe /S` → exit 0; каталог `C:\Temp\hub-updater-install-test` удалён, запись `Uninstall\AI Context Hub` удалена; удалён созданный тестом ключ `HKCU\Software\shtakan\AI Context Hub` (указывал на временный каталог) |
| Очистка | `C:\Temp\ai-context-hub-updater-test` (ключ, профиль, серверы, артефакты, логи) удалён; временные каталоги `AI Context Hub-0.1.1-updater-*` удалены; dev-ключ отсутствует (`dev_key_exists=False`); `%APPDATA%\AI-Context-Hub` (создан 13.12, не тестом) не трогался; релизные desktop-приложения не затрагивались |

## Гейты

- `cargo fmt --check` — exit 0.
- `cargo check --offline` — OK (без предупреждений).
- `cargo test --lib --offline` — **11 passed, 0 failed** (6 прежних тестов
  настроек + 5 новых: semver-сравнение версий, клампинг прогресса,
  допустимые вызывающие команды обновления, безопасность основного конфига,
  локальность тестового overlay и совпадение pubkey).
- `cargo build --offline` — OK (debug-бинарник обновлён).
- `npm run check` — OK (bundle + `node --check`).
- `npm run models:check` — OK (`61` записей).
- `npm run health` — `failures=0`, `warnings=1` (только ожидаемый
  `profile login`: cookies в `%APPDATA%\AI-Context-Hub` отсутствуют).
- Синтаксис inline-скрипта `ui/index.html` — `new Function(...)` OK
  (11 747 символов); `node --check tools/make-latest-json.mjs` — OK.
- Временные файлы и приватный тестовый ключ удалены; версия hub осталась
  `0.1.0`.

**Вывод:** Tauri updater для hub реализован и проверен end-to-end на локальном
HTTP-канале: проверка, загрузка, проверка подписи и привязки версии, отказ при
подмене, офлайн-поведение, подтверждение установки, NSIS-обновление с
перезапуском и чистое удаление. Для production-канала нужны действия
владельца: production-ключ, HTTPS-URL и публикация (см.
[AUTO-UPDATE-2026-12-14.md](AUTO-UPDATE-2026-12-14.md)).
