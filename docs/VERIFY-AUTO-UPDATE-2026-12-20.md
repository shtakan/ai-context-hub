# Живая проверка автообновления 0.1.1 → 0.1.2 (dry-run) — 2026-12-20

Статус: **PASS (dry-run, без реальной установки 0.1.2).** Проверены живой
GitHub-канал обновлений, обнаружение версии, скачивание установщика 0.1.2,
проверка minisign-подписи и версии во временном профиле. Реальная установка
0.1.2 через updater (с перезапуском) не выполнялась.

## Условия

- Baseline: официальный `AI.Context.Hub_0.1.1_x64-setup.exe` (скачан с GitHub
  Release `v0.1.1`, 2 180 434 B, SHA-256
  `5FA50AF17655C8BF396A25C68CD400655345EFE31972E96C0E9DB4A1468C8C4E` — совпал),
  тихо установлен во временный каталог `C:\Temp\hub-updater-install-test`
  (`/S /NS /D=...`), `ProductVersion/FileVersion 0.1.1`, ярлыки не создавались.
- Запуск 0.1.1 с временным профилем `AI_CM_HUB_PROFILE_DIR`, четырьмя
  локальными заглушками `127.0.0.1:8781–8784` и CDP `127.0.0.1:9335`.
- Production pubkey в сборке 0.1.1 (`09D0D3145E5E52B3`), endpoint
  `https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`.

## Результаты

- Автопроверка при старте: чип `Update v0.1.2`, класс
  `update-chip available`, title `Click to install update v0.1.2`.
- `hub_check_update` → `{currentVersion:"0.1.1", available:true, version:"0.1.2",
  publishedAt:"2026-12-20T13:16:11.281Z", notes:"..."}`.
- `hub_download_install_update {dryRun:true}` → `{version:"0.1.2",
  bytes:2212440, signatureVerified:true, installed:false, dryRun:true}` —
  установщик скачан с живого GitHub, подпись и версия проверены.
- Процесс остался 0.1.1 (`installed:false`), чип по-прежнему предлагает
  `Update v0.1.2`.

## Очистка

- Процесс 0.1.1 остановлен, stub-сервер остановлен.
- `uninstall.exe /S` → exit 0; каталог `C:\Temp\hub-updater-install-test` и
  запись `HKCU\...\Uninstall\AI Context Hub` удалены; процессов
  `ai-context-hub` нет. Временный каталог `C:\Temp\opencode\updater-e2e-012`
  удалён.

## Границы

- Полный E2E (реальная установка 0.1.2 через updater, перезапуск, проверка
  `available:false`) не выполнялся — выбран режим dry-run.

## Живая проверка 0.1.2 → 0.1.3 (dry-run) — 2026-12-20

Статус: **PASS (dry-run).** Аналогично предыдущей проверке, после публикации
`v0.1.3`; реальная установка 0.1.3 через updater не выполнялась.

- Baseline: официальный `AI.Context.Hub_0.1.2_x64-setup.exe` (2 212 440 B,
  SHA-256 `FA8FC9939BF091EEC715B53AF0E931B432DA096F669A76D039A50A6159079EA3`
  — совпал) тихо установлен во временный каталог
  `C:\Temp\hub-updater-install-test`; `ProductVersion 0.1.2`.
- Запуск с временным профилем, четырьмя заглушками `127.0.0.1:8781–8784` и
  CDP `127.0.0.1:9335`.
- Автопроверка при старте: чип `Update v0.1.3` (`update-chip available`).
- `hub_check_update` → `{currentVersion:"0.1.2", available:true,
  version:"0.1.3", publishedAt:"2026-12-20T13:42:21.966Z", notes:"..."}`.
- `hub_download_install_update {dryRun:true}` → `{version:"0.1.3",
  bytes:2213418, signatureVerified:true, installed:false, dryRun:true}`.
- Очистка: процесс и stub-сервер остановлены; `uninstall.exe /S` → exit 0,
  каталог установки и запись Uninstall удалены, процессов нет; временные
  каталоги удалены.

## Живая проверка 0.1.3 → 0.1.4 (dry-run) — 2026-12-20

Статус: **PASS (dry-run).** После публикации `v0.1.4`; реальная установка
0.1.4 через updater не выполнялась.

- Baseline: официальный `AI.Context.Hub_0.1.3_x64-setup.exe` (2 213 418 B,
  SHA-256 `90E6A5F8CDFA7B62BF8B6005903751F0A13F955C1DD050CE10ADDFE981C8FC24`
  — совпал) тихо установлен во временный каталог
  `C:\Temp\hub-updater-install-test`; `ProductVersion 0.1.3`.
- Запуск с временным профилем, четырьмя заглушками `127.0.0.1:8781–8784` и
  CDP `127.0.0.1:9335`.
- Автопроверка при старте: чип `Update v0.1.4` (`update-chip available`).
- `hub_check_update` → `{currentVersion:"0.1.3", available:true,
  version:"0.1.4", publishedAt:"2026-12-20T15:11:24.732Z", notes:"..."}`.
- `hub_download_install_update {dryRun:true}` → `{version:"0.1.4",
  bytes:2213328, signatureVerified:true, installed:false, dryRun:true}`.
- Очистка: процесс, stub-сервер и оставшиеся WebView2-процессы временного
  профиля остановлены; `uninstall.exe /S` → exit 0, каталог установки и запись
  Uninstall удалены; временные каталоги удалены.

## Живая проверка 0.1.4 → 0.1.5 (dry-run) — 2026-12-23

Статус: **PASS (dry-run).** После публикации `v0.1.5`; реальная установка
0.1.5 через updater не выполнялась.

- Baseline: официальный `AI.Context.Hub_0.1.4_x64-setup.exe` (2 213 328 B,
  SHA-256 `AE12FF8B1166F1A144087ABD3EC49858CBC444D861F8C2DF71098170E0E90B97`
  — совпал) тихо установлен во временный каталог
  `C:\Temp\hub-updater-install-test`; `ProductVersion 0.1.4`.
- Запуск с временным профилем, четырьмя заглушками `127.0.0.1:8781–8784` и
  CDP `127.0.0.1:9335`.
- Автопроверка при старте: чип `Update v0.1.5` (`update-chip available`).
- `hub_check_update` → `{currentVersion:"0.1.4", available:true,
  version:"0.1.5", publishedAt:"2026-12-23T06:09:26.544Z", notes:"..."}`.
- `hub_download_install_update {dryRun:true}` → `{version:"0.1.5",
  bytes:2213861, signatureVerified:true, installed:false, dryRun:true}`.
- Очистка: процесс, stub-сервер и WebView2-процессы временного профиля
  остановлены; `uninstall.exe /S` → exit 0, каталог установки и запись
  Uninstall удалены; временные каталоги удалены.
