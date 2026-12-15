# Проверка автообновления с production-ключом — 2026-12-15

Статус: **локальный E2E PASS; GitHub Release `v0.1.0` опубликован, живой
endpoint проверен — PASS (2026-12-15)**. Проверен тот же код обновления, что и
2026-12-14, но с production-ключом (`09D0D3145E5E52B3`) и production pubkey в
основном конфиге и тестовом overlay.

## Что настроено

- Публичный репозиторий: `https://github.com/shtakan/ai-context-hub`
  (создан 2026-12-15, default branch `main`).
- Коммиты hub: `9000ed5` — production pubkey в
  `src-tauri/tauri.conf.json` и `src-tauri/tauri.updater-test.conf.json`;
  `d6a12a1` — endpoint
  `https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`.
- Ключевая пара создана владельцем вне репозитория с паролем; приватный ключ
  и пароль не печатались, не коммитились и не передавались агенту. В git
  попал только публичный ключ.
- Версия осталась `0.1.0`; bump/tag/release не делались.

## Протокол и результаты

Условия: временный каталог `C:\Temp\ai-context-hub-updater-verify` (удалён
после теста), временный профиль WebView2, stub-страница
`http://127.0.0.1:8781/` с `#ai-context-widget .ai-widget-text = 12%`,
CDP `127.0.0.1:9335`, локальный HTTP-сервер `127.0.0.1:8790`.
Текст чатов не читался.

- **Подписанная сборка 0.1.1:** `npx tauri build` с
  `src-tauri/tauri.updater-test.conf.json` и временным overlay
  `{"version":"0.1.1"}`; `TAURI_SIGNING_PRIVATE_KEY` указывал на production
  ключ, пароль введён владельцем в интерактивном запросе CLI.
  - `AI Context Hub_0.1.1_x64-setup.exe` — **2 136 933 B**, SHA-256
    `C4B98DBE3A26D6D655E88CCE4ECD31E742A13ACFCA0E370B02AA4B433B7D5B97`;
  - `.sig` — 444 B, trusted comment
    `timestamp:1797334289  file:AI Context Hub_0.1.1_x64-setup.exe  version:0.1.1`;
    key id в подписи соответствует production pubkey `09D0D3145E5E52B3`.
- **Baseline 0.1.0:** `npx tauri build --no-bundle --config
  src-tauri/tauri.updater-test.conf.json`, запуск из `run\ai-context-hub.exe`
  (`ProductVersion 0.1.0`).
- **Манифест:** `tools/make-latest-json.mjs --version 0.1.1 --allow-local-http`
  с URL `http://127.0.0.1:8790/AI%20Context%20Hub_0.1.1_x64-setup.exe`.

| Проверка | Результат |
|---|---|
| Автопроверка через ~2.5 с | chip `Update v0.1.1`, класс `update-chip available`, title `Click to install update v0.1.1` |
| `hub_check_update` вручную | `{currentVersion:"0.1.0", available:true, version:"0.1.1"}` |
| Dry-run `hub_download_install_update {dryRun:true}` | `{version:"0.1.1", bytes:2136933, signatureVerified:true, installed:false, dryRun:true}`; сервер отдал `GET ...setup.exe 200` |
| Подмена версии в манифесте: 0.1.2 с подписью 0.1.1 | `hub_check_update` вернул `available:true, version:"0.1.2"`; dry-run отклонён: `The update was signed for version 0.1.1 but the update endpoint announced version 0.1.2…` |
| Подмена байта в подписи | dry-run отклонён: `The signature verification failed` |
| Полная установка через updater | процесс baseline завершился; установлен 0.1.1 в `C:\Temp\hub-updater-install-test` (`ai-context-hub.exe` 6 522 368 B, `ProductVersion 0.1.1`, `FileVersion 0.1.1`; `uninstall.exe` 79 478 B) |
| Реестр установки | `HKCU\...\Uninstall\AI Context Hub`: `DisplayVersion 0.1.1`, `InstallLocation C:\Temp\hub-updater-install-test` |
| Перезапуск после установки | процесс из `C:\Temp\hub-updater-install-test\ai-context-hub.exe`, CDP 9335 поднялся, stub загружен; `hub_check_update` → `{currentVersion:"0.1.1", available:false}` |
| Удаление | `uninstall.exe /S` — каталог и запись Uninstall удалены |

## Очистка

Временные HTTP-серверы, профиль, stub, логи, baseline и тестовые артефакты в
`C:\Temp\ai-context-hub-updater-verify` удалены; тестовая установка удалена;
процессов `ai-context-hub` не осталось. Production-ключ остался вне
репозитория; в git — только публичный ключ. Рабочее дерево hub после
коммитов `d6a12a1` чистое.

## Публикация и живая проверка v0.1.0 (2026-12-15)

- Production-сборка основного конфига владельцем (пароль введён интерактивно):
  `AI Context Hub_0.1.0_x64-setup.exe` — 2 136 158 B, SHA-256
  `0A6EB1EE646DD4336F1210AB8243101F597521BA7528AB52188C1FAA1F0CB13D`,
  `.sig` 444 B (`version:0.1.0`, key id `09D0D3145E5E52B3`).
- Тег `v0.1.0` → `4edaae4`; GitHub Release `v0.1.0` (draft=false,
  prerelease=false) с ассетами `AI.Context.Hub_0.1.0_x64-setup.exe`
  (2 136 158 B; GitHub заменил пробелы в имени на точки) и `latest.json`
  (1 359 B).
- `https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`
  → 200, version `0.1.0`, URL ассета доступен; скачанный установщик совпал по
  SHA-256 с локальным.
- Временный baseline 0.0.9 (main config + временный overlay версии, без
  установки): auto-check `Update v0.1.0`; `hub_check_update` →
  `{currentVersion:"0.0.9", available:true, version:"0.1.0"}`; dry-run
  загрузка → `{version:"0.1.0", bytes:2136158, signatureVerified:true}`.
- Сборка 0.1.0: `hub_check_update` → `{currentVersion:"0.1.0",
  available:false}`. Временные каталоги, серверы, профили и процессы удалены.

## Что осталось

- Решение по Authenticode-подписи установщика.
- Следующие релизы (bump/тег/сборка/публикация) — только по прямой команде
  владельца.
