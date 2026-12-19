# Проверка и публикация AI Context Hub v0.1.1 — 2026-12-19

Статус: **v0.1.1 собран с production-ключом, подпись проверена, GitHub Release
опубликован и живой endpoint проверен.**

## Что изменилось относительно v0.1.0

- Новая иконка приложения: исходник `src-tauri/icons/icon-source.png`
  (1254×1254, RGBA), набор размеров сгенерирован `npx tauri icon` и закоммичен
  в `src-tauri/icons/` (`32x32.png`, `128x128.png`, `128x128@2x.png`,
  `icon.ico`, `icon.png`) — `b47e446`, `5c5ccf8`.
- `bundle.windows.nsis.installerIcon` и `uninstallerIcon` указывают на
  `icons/icon.ico`: установщик и деинсталлятор тоже используют новую иконку
  (`c7355f5`).
- Версия поднята 0.1.0 → **0.1.1** согласованно: `package.json`,
  `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
  `src-tauri/tauri.conf.json`, пин в `src-tauri/src/lib.rs` — `621c60d`.
- `npm run check` — OK; `cargo test --lib` — 11/11 passed.

## Сборка и подпись

Подписанная сборка выполнена владельцем в интерактивном PowerShell с
production-ключом (`TAURI_SIGNING_PRIVATE_KEY` = путь к ключу,
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` вводился скрыто и в репозиторий/логи не
попадал):

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\Users\oleg\ai-context-hub-keys\ai-context-hub.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '<введён скрыто>'
npm run tauri:build
```

Результат:

- `AI Context Hub_0.1.1_x64-setup.exe` — **2 180 434 B**, SHA-256
  `5FA50AF17655C8BF396A25C68CD400655345EFE31972E96C0E9DB4A1468C8C4E`;
- `AI Context Hub_0.1.1_x64-setup.exe.sig` — 444 B;
- `ProductVersion` / `FileVersion` — `0.1.1`.

Проверка `.sig` (без приватного ключа, по production pubkey из
`tauri.conf.json`):

- key id — **`09D0D3145E5E52B3`**, совпадает с pubkey;
- trusted comment: `timestamp:1797698285	file:AI Context Hub_0.1.1_x64-setup.exe	version:0.1.1`;
- алгоритм `ED` (Ed25519 over BLAKE2b-512 файла); основная подпись и global
  signature — **valid**;
- иконка, извлечённая из `setup.exe`, — новая (градиентное кольцо с четырьмя
  пузырями чата).

## latest.json и релиз

`node tools/make-latest-json.mjs` (1 423 B):

- `version: "0.1.1"`, targets `windows-x86_64-nsis` и `windows-x86_64`;
- URL:
  `https://github.com/shtakan/ai-context-hub/releases/download/v0.1.1/AI.Context.Hub_0.1.1_x64-setup.exe`;
- signature в манифесте совпадает с `.sig`.

Публикация (2026-12-19):

- тег `v0.1.1` → `621c60d` (annotated, запушен);
- GitHub Release **AI Context Hub v0.1.1** — draft=false, prerelease=false,
  latest=true; ассеты:
  - `AI.Context.Hub_0.1.1_x64-setup.exe` — 2 180 434 B, SHA-256
    `5FA50AF17655C8BF396A25C68CD400655345EFE31972E96C0E9DB4A1468C8C4E`;
  - `latest.json` — 1 423 B.
- Живой endpoint `releases/latest/download/latest.json` → HTTP 200, version
  `0.1.1`, подпись совпадает с локальным `.sig`; скачивание
  `releases/download/v0.1.1/AI.Context.Hub_0.1.1_x64-setup.exe` → HTTP 200,
  2 180 434 B, SHA-256 совпал.

## Границы проверки

- Живой E2E-цикл автообновления 0.1.0 → 0.1.1 (dry-run + установка) в этой
  сессии **не выполнялся**: проверены подпись, `latest.json`, ассеты и endpoint.
  Полный локальный E2E с production-ключом выполнялся ранее для 0.0.9 → 0.1.0
  (см. `VERIFY-AUTO-UPDATE-2026-12-15.md`).
- Установщик по-прежнему без Authenticode (только minisign updater-подпись).
- Тестовая установка `C:\Temp\hub-updater-install-test` (HKCU uninstall entry,
  ProductVersion 0.1.1) — временная; удаляется через `uninstall.exe /S`.
