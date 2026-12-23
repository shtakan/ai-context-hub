# Автообновление AI Context Hub — 2026-12-14

Статус: **реализовано, опубликовано и проверено локально и живьём (2026-12-15);
текущий релиз — v0.1.5 (2026-12-23, автосворачивание цепочек рассуждений
DeepSeek, подписанная сборка).**
В `tauri.conf.json` и тестовом overlay стоит production pubkey
(`09D0D3145E5E52B3`), endpoint —
`https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`
(публичный репозиторий `https://github.com/shtakan/ai-context-hub`).
Опубликован GitHub Release `v0.1.5` с установщиком и `latest.json`; живой
endpoint, подпись, ассеты и dry-run обновления 0.1.4 → 0.1.5 проверены
2026-12-23. Ранее: `v0.1.4` (2026-12-20, overlay Gemini и лишний бейдж),
`v0.1.3` (2026-12-20, диалог «Сохранить как»), `v0.1.2` (2026-12-20, экспорт
чата), `v0.1.1` (2026-12-19, новая иконка), `v0.1.0` (2026-12-15, первый
production-релиз). См.
[DEEPSEEK-THINK-COLLAPSE-2026-12-23.md](DEEPSEEK-THINK-COLLAPSE-2026-12-23.md),
[FIX-OVERLAY-GEMINI-2026-12-20.md](FIX-OVERLAY-GEMINI-2026-12-20.md),
[EXPORT-2026-12-20.md](EXPORT-2026-12-20.md),
[VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md),
[VERIFY-AUTO-UPDATE-2026-12-19.md](VERIFY-AUTO-UPDATE-2026-12-19.md) и
[VERIFY-AUTO-UPDATE-2026-12-15.md](VERIFY-AUTO-UPDATE-2026-12-15.md).
История dev/test-ключа — ниже; подробности первой локальной проверки —
в [VERIFY-AUTO-UPDATE-2026-12-14.md](VERIFY-AUTO-UPDATE-2026-12-14.md).

## Что сделано

- **Плагин:** `tauri-plugin-updater = "=2.14.1"` (совместим с `tauri = "=2.12.7"`,
  требует Rust ≥ 1.90; в `src-tauri/Cargo.toml` `rust-version` поднят
  1.85 → 1.90; в системе `rustc 1.100.0`). Плагин зарегистрирован в
  `run()` через `tauri_plugin_updater::Builder::new().build()`.
- **Rust-команды** (локальные webview вызывают их через
  `window.__TAURI__.core.invoke`; JS-команды плагина и `updater:*` capability
  не выдаются):
  - `hub_check_update` — `UpdaterExt::updater_builder().timeout(15 s)` +
    `check()`; возвращает `{ currentVersion, available, version, notes,
    publishedAt }`. Найденный `Update` хранится в `UpdateState.pending`.
    Версия дополнительно проверяется через `semver` (`is_newer_version`).
    При ошибке/отсутствии обновления pending очищается.
  - `hub_download_install_update` (необязательный `dryRun` для диагностики) —
    берёт pending `Update`, ставит таймаут загрузки 120 с, вызывает
    `Update::download` (потоково, с проверкой minisign-подписи и
    `requireSignedVersion`), шлёт прогресс `hub-update-progress` в `hubbar`
    (не чаще 128 KiB / 120 мс) и затем `Update::install(&bytes)` (повторная
    проверка подписи, извлечение NSIS-инсталлятора во временную папку,
    запуск и выход процесса на Windows). Параллельная загрузка/установка
    блокируется `AtomicBool`.
  - Обе команды дополнительно проверяют вызывающий webview
    (`ensure_local_update_caller`): разрешены только `hubbar` и
    `hubsettings`. Remote-страницы, как и раньше, отсекаются Tauri ACL
    (проверено: `Command hub_check_update not allowed by ACL`).
- **Конфиг `src-tauri/tauri.conf.json`:**
  - `bundle.active: true`, `bundle.targets: ["nsis"]`,
    `bundle.createUpdaterArtifacts: true`,
    `bundle.windows.nsis.installMode: "currentUser"`,
    `bundle.windows.nsis.installerIcon` и `uninstallerIcon` = `icons/icon.ico`
    (с 2026-12-19 установщик и деинсталлятор используют иконку приложения) —
    установщик NSIS на пользователя, без admin и без `C:\Program Files`.
  - `plugins.updater`: `pubkey` (production, key id `09D0D3145E5E52B3`, см.
    ниже), `endpoints`:
    `["https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json"]`,
    `requireSignedVersion: true`. Опасных флагов
    (`dangerousInsecureTransportProtocol`, `dangerousAcceptInvalidCerts`,
    `dangerousAcceptInvalidHostnames`) и `http://` в основном конфиге нет.
- **Тестовый overlay** `src-tauri/tauri.updater-test.conf.json` — только для
  `tauri build --config ...`: локальный `http://127.0.0.1:8790/latest.json`,
  `dangerousInsecureTransportProtocol: true`, production pubkey (unit-тест
  требует, чтобы overlay доверял тому же ключу, что и основной конфиг),
  `requireSignedVersion: true`, `windows.installMode: "passive"` и
  `installerArgs: ["/NS", "/D=C:\\Temp\\hub-updater-install-test"]`, чтобы
  локальный тест установки не создавал ярлыки и не ставил приложение в
  систему. Основной конфиг этот overlay не использует.
- **UI верхней панели** (`ui/index.html`): кнопка `⤓` и chip статуса
  `#update-status`. Панель настроек этапа A не менялась.
  - Автопроверка один раз через 2.5 с после загрузки панели; при ошибке
    (нет сети/канал недоступен) она молчаливая и не мешает запуску.
  - Ручная проверка кликом: `Checking…` → `Update vX` / `Up to date` /
    `Update failed` (полный текст ошибки в `title`).
  - Установка — в два клика без блокирующего `confirm()`: `Update vX` →
    `Install vX?` (подтверждение, автоматически отменяется через 10 с) →
    `Downloading… N%` → `Installing vX…` → инсталлятор перезапускает hub.
  - Прогресс приходит событием `hub-update-progress` из Rust.
- **Манифест канала:** `tools/make-latest-json.mjs` собирает статический
  `latest.json` Tauri v2 из `.sig`-файла. Требует `https://`; обычный
  `http://` допускается только для `127.0.0.1`/`localhost` и только с
  `--allow-local-http` (для локального теста). По умолчанию пишет платформы
  `windows-x86_64-nsis` и `windows-x86_64`.
- **`.gitignore`:** добавлены `*.key`, `*.key.pub`, `*.pem`.
- **Сгенерированные схемы:** `src-tauri/gen/schemas/*` обновились после
  подключения плагина (в них появились permissions `updater`), как и раньше
  при изменении состава плагинов. Capability-файлы `hub-bar.json` /
  `hub-settings.json` не менялись: `updater:*` никому не выдан.

## Ключи подписи

### Production-ключ (с 2026-12-15)

- Ключевая пара создана владельцем 2026-12-15 вне репозитория
  (`npx tauri signer generate -w <путь вне репозитория>`) с надёжным паролем;
  key id публичного ключа — `09D0D3145E5E52B3`. Приватный ключ и пароль
  хранятся только в защищённом хранилище владельца, в репозиторий и docs не
  попадают (`.gitignore` исключает `*.key`, `*.key.pub`, `*.pem`).
- Публичный ключ (не секрет) прописан в `src-tauri/tauri.conf.json` и
  `src-tauri/tauri.updater-test.conf.json`. Приватный ключ не печатался и не
  коммитился.
- Endpoint: `https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`;
  репозиторий публичный — `https://github.com/shtakan/ai-context-hub`.
- Для сборки подписи используются `TAURI_SIGNING_PRIVATE_KEY` (путь к файлу или
  содержимое) и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (или интерактивный запрос
  пароля CLI; пароль не передаётся через аргументы командной строки).
- Публичных сборок с dev/test-ключом нет; если у кого-то осталась локальная
  тестовая сборка с ним, автоматически обновиться до production-сборки она не
  сможет — первый релиз ставится вручную.

### Dev/test-ключ — история (2026-12-14)

В первой локальной проверке (до 2026-12-15) использовался временный публичный
ключ `F2A315B6B7975B0F`:

```text
dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEYyQTMxNUI2Qjc5NzVCMEYKUldRUFc1ZTN0aFdqOHFyS3BWNVljTVZlNEVObmNndFJObGM2SGhjajRxQmJ5TFRGNSs5TWNvMlgK
```

- Ключевая пара сгенерирована 2026-12-14 командой
  `npx tauri signer generate --ci -w C:\Temp\ai-context-hub-updater-test\dev.key`
  (без пароля) **только для локального теста**. Приватный ключ не печатался,
  не коммитился и **удалён после теста** вместе со всем каталогом
  `C:\Temp\ai-context-hub-updater-test` (проверено: каталога нет).
- Публичный ключ — не секрет; в конфиге он больше не используется и оставлен
  в этом разделе только как история. Подписать им что-либо уже нельзя:
  приватный ключ удалён.

## Сборка и подпись

Нужны Node.js 22+, Rust ≥ 1.90, WebView2, Tauri CLI 2.12.x. NSIS Tauri CLI
использует из `%LOCALAPPDATA%\tauri\NSIS` (`makensis.exe`).

```powershell
# Версия берётся из src-tauri/tauri.conf.json (сейчас 0.1.5);
# перед релизом поднять её согласованно (tauri.conf.json / Cargo.toml / package.json).
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\secure\ai-context-hub.key'   # путь или содержимое ключа
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '<пароль ключа>'
npm run tauri:build
```

Результат в `src-tauri/target/release/bundle/nsis/`:

- `AI Context Hub_<version>_x64-setup.exe` — NSIS-инсталлятор (currentUser);
- `AI Context Hub_<version>_x64-setup.exe.sig` — подпись для манифеста
  обновления (`tauri build` автоматически кладёт версию в trusted comment
  подписи; это проверяется при `requireSignedVersion: true`).

Если ключ не соответствует `pubkey` в конфиге, CLI предупреждает о
несовпадении. Для локальной сборки без подписи можно
`npm run tauri:build -- --no-sign`, но для канала обновлений она не годится.
`cargo build` / `cargo test` / `tauri dev` ключ не требуют.

Ручная подпись без `tauri build`:

```powershell
npx tauri signer sign --app-version <version> -f <key> --password <password> <setup.exe>
```

(обязательно с `--app-version`, иначе `requireSignedVersion` отклонит
обновление).

## Канал обновлений

Канал — статический HTTPS-манифест `latest.json` + установщик. Endpoint в
`tauri.conf.json`:
`https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`.
**Текущий опубликованный релиз — GitHub Release `v0.1.5`** (2026-12-23, tag
`v0.1.5` → `71cc757`, draft=false, prerelease=false, latest=true) с ассетами:

- `AI.Context.Hub_0.1.5_x64-setup.exe` — 2 213 861 B, SHA-256
  `2743EF368F0AE02FD91E1FC8EB55DF4BF8873ED1C5DA3058299F47DB8F1971B7`
  (автосворачивание цепочек рассуждений DeepSeek; GitHub нормализовал пробелы
  в имени файла в точки);
- `latest.json` — 1 471 B, version `0.1.5`.

```powershell
node tools/make-latest-json.mjs `
  --version 0.1.5 `
  --notes "AI Context Hub v0.1.5: DeepSeek reasoning chains auto-collapse by default via native header click; manually expanded blocks stay open" `
  --url "https://github.com/shtakan/ai-context-hub/releases/download/v0.1.5/AI.Context.Hub_0.1.5_x64-setup.exe" `
  --signature-file "src-tauri/target/release/bundle/nsis/AI Context Hub_0.1.5_x64-setup.exe.sig" `
  --out latest.json
```

Предыдущие релизы: `v0.1.4` (2026-12-20, tag `v0.1.4` → `3b5f483`, overlay
Gemini и лишний бейдж: `AI.Context.Hub_0.1.4_x64-setup.exe` 2 213 328 B,
`latest.json` 1 506 B), `v0.1.3` (2026-12-20, tag `v0.1.3` → `3635c8b`, диалог
«Сохранить как»: `AI.Context.Hub_0.1.3_x64-setup.exe` 2 213 418 B,
`latest.json` 1 491 B), `v0.1.2` (2026-12-20, tag `v0.1.2` → `d6f74ac`, экспорт
чата: `AI.Context.Hub_0.1.2_x64-setup.exe` 2 212 440 B, `latest.json`
1 485 B), `v0.1.1` (2026-12-19, tag `v0.1.1` → `621c60d`, новая иконка:
`AI.Context.Hub_0.1.1_x64-setup.exe` 2 180 434 B, `latest.json` 1 423 B) и
первый production-релиз `v0.1.0` (2026-12-15, tag `v0.1.0` → `4edaae4`)
остаются доступными как предыдущие GitHub Release.

Инструмент отклонит `http://` (кроме `127.0.0.1`/`localhost` с
`--allow-local-http`), невалидную версию/URL и файл подписи, не похожий на
Tauri/minisign-подпись. Пример `latest.json` (static format):

```json
{
  "version": "0.1.1",
  "notes": "What changed",
  "pub_date": "2026-12-14T20:00:00.000Z",
  "platforms": {
    "windows-x86_64-nsis": { "signature": "<содержимое .sig>", "url": "https://<host>/...exe" },
    "windows-x86_64": { "signature": "<содержимое .sig>", "url": "https://<host>/...exe" }
  }
}
```

Порядок для следующего релиза (только по прямой команде владельца):

1. Поднять версию согласованно в `tauri.conf.json` / `Cargo.toml` /
   `package.json`, собрать с production signing env, получить `.exe` и `.sig`.
2. Сгенерировать `latest.json`, создать GitHub Release в
   `shtakan/ai-context-hub` с тегом и приложить установщик и `latest.json` как
   ассеты. URL в манифесте должен быть прямым HTTPS-URL на артефакт
   (`releases/download/<tag>/...`) с учётом нормализации имени файла GitHub;
   endpoint использует `releases/latest/download/latest.json`, поэтому релиз
   должен быть опубликован (не draft) и не помечен prerelease.
3. Проверить обновление на чистой копии предыдущей версии с боевым endpoint.
4. Не публиковать теги/релизы без прямой команды. Понижение версии
   (`allowDowngrades`) выключено; откат — только выпуском более высокой
   версии со старым кодом.

## Локальная проверка

Полный протокол и цифры — в
[VERIFY-AUTO-UPDATE-2026-12-14.md](VERIFY-AUTO-UPDATE-2026-12-14.md)
(первая проверка с dev/test-ключом) и
[VERIFY-AUTO-UPDATE-2026-12-15.md](VERIFY-AUTO-UPDATE-2026-12-15.md)
(production-ключ). Кратко:

- собран тестовый установщик 0.1.1 (`2 136 886 B`) с overlay и подписью
  временным dev-ключом (trusted comment `version:0.1.1`);
- собран baseline 0.1.0 (`--no-bundle --config tauri.updater-test.conf.json`),
  запущен из `C:\Temp\...\run`, профиль и заглушка сайта — в `C:\Temp`;
- локальный HTTP-сервер `127.0.0.1:8790` отдавал `latest.json` и установщик;
- проверено: автопроверка и ручная проверка видят `v0.1.1`; dry-run
  загрузка `2 136 886 B` с валидной подписью; подмена байта отклоняется
  (`The signature verification failed`); подмена версии в манифесте
  отклоняется (`signed for version 0.1.1 ... announced version 0.1.2`);
  та же версия → `available: false`; remote-страница не может вызвать
  команду (`not allowed by ACL`); офлайн — тихая автопроверка, ручная
  `Update failed`, приложение работает; подтверждение установки в два клика;
  полная установка в `C:\Temp\hub-updater-install-test` (без ярлыков и без
  Program Files) с перезапуском уже версии 0.1.1 и последующим удалением
  тестовой установки;
- основной `tauri.conf.json` (без overlay) также собирается в NSIS +
  `.sig` (`2 136 393 B`).
- **2026-12-15, production-ключ:** сборка 0.1.1 через временный overlay
  `{"version":"0.1.1"}` (`2 136 933 B`, `.sig` с `version:0.1.1`, key id
  `09D0D3145E5E52B3`); baseline 0.1.0 с test overlay; auto-check `Update
  v0.1.1`; dry-run `signatureVerified:true`; подмена версии и подписи
  отклонена; полная установка в `C:\Temp\hub-updater-install-test`,
  перезапуск 0.1.1, `available:false`, удаление через `uninstall.exe /S`.

## Живая проверка и публикация v0.1.0 (2026-12-15)

- Production-сборка основного конфига владельцем (пароль введён интерактивно):
  `AI Context Hub_0.1.0_x64-setup.exe` — **2 136 158 B**, SHA-256
  `0A6EB1EE646DD4336F1210AB8243101F597521BA7528AB52188C1FAA1F0CB13D`;
  `.sig` 444 B, trusted comment `version:0.1.0`, key id совпадает с
  production pubkey. Собран `latest.json` 1 359 B.
- Опубликован GitHub Release `v0.1.0` (2 ассета); `releases/latest/download/latest.json`
  → 200; скачанный с GitHub установщик совпал по SHA-256 с локальным.
- Временный baseline 0.0.9 (main config + временный overlay версии, без
  установки): auto-check `Update v0.1.0`; `hub_check_update` →
  `{currentVersion:"0.0.9", available:true, version:"0.1.0"}`; dry-run →
  `{version:"0.1.0", bytes:2136158, signatureVerified:true}`.
- Сборка 0.1.0: `hub_check_update` → `{currentVersion:"0.1.0",
  available:false}`. Временные каталоги, серверы, профили и процессы удалены.
  Протокол: [VERIFY-AUTO-UPDATE-2026-12-15.md](VERIFY-AUTO-UPDATE-2026-12-15.md).

### Публикация v0.1.1 (2026-12-19)

- Новая иконка: `src-tauri/icons/icon-source.png` → `npx tauri icon` →
  `src-tauri/icons/*` (`b47e446`, `5c5ccf8`); `installerIcon`/`uninstallerIcon`
  в `tauri.conf.json` (`c7355f5`). Версия 0.1.1 (`621c60d`); `npm run check`,
  `cargo test --lib` 11/11 — OK.
- Владелец собрал подписанный установщик с production-ключом (пароль вводился
  скрыто): `AI Context Hub_0.1.1_x64-setup.exe` 2 180 434 B / SHA-256
  `5FA50AF17655C8BF396A25C68CD400655345EFE31972E96C0E9DB4A1468C8C4E`,
  `.sig` 444 B, `version:0.1.1`, key id `09D0D3145E5E52B3`; основная и global
  подписи проверены — valid.
- `latest.json` 1 423 B; GitHub Release `v0.1.1` (latest) с установщиком и
  манифестом; живой endpoint вернул HTTP 200, version `0.1.1`, подпись
  совпала с `.sig`, скачанный `.exe` совпал по размеру и SHA-256.
### Публикация v0.1.2 (2026-12-20)

- Реализован экспорт чата (см. [EXPORT-2026-12-20.md](EXPORT-2026-12-20.md)):
  overlay настроек расширения (ручной экспорт MD/JSON/TXT, PDF скрыт),
  нативные загрузки WebView2 в Downloads, глобальный автоэкспорт в Settings;
  версия 0.1.2 (`d6f74ac`, коммиты `bdd2d00`/`14d5ac9`/`d6f74ac`).
- Владелец собрал подписанный установщик с production-ключом (пароль вводился
  скрыто): `AI Context Hub_0.1.2_x64-setup.exe` 2 212 440 B / SHA-256
  `FA8FC9939BF091EEC715B53AF0E931B432DA096F669A76D039A50A6159079EA3`,
  `.sig` 444 B, `version:0.1.2`, key id `09D0D3145E5E52B3`; основная и global
  подписи проверены — valid, иконка установщика новая.
- `latest.json` 1 485 B; GitHub Release `v0.1.2` (latest) с установщиком и
  манифестом; живой endpoint вернул HTTP 200, version `0.1.2`, подпись
  совпала с `.sig`, скачанный `.exe` совпал по размеру и SHA-256.
- Живой E2E автообновления 0.1.1 → 0.1.2 (реальная установка) не выполнялся;
  живая dry-run проверка (обнаружение 0.1.2, скачивание и проверка подписи без
  установки) пройдена 2026-12-20 — см.
  [VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md).

### Публикация v0.1.3 (2026-12-20)

- Реализован выбор места сохранения при экспорте (см.
  [EXPORT-2026-12-20.md](EXPORT-2026-12-20.md)): нативный диалог «Сохранить
  как» в Downloads с именем/фильтром от экспортёра, отмена отменяет загрузку,
  автоподтверждение WebView2-разрешения на несколько загрузок; версия 0.1.3
  (`3635c8b`, коммиты `70752d9`/`3635c8b`).
- Владелец собрал подписанный установщик с production-ключом (пароль вводился
  скрыто): `AI Context Hub_0.1.3_x64-setup.exe` 2 213 418 B / SHA-256
  `90E6A5F8CDFA7B62BF8B6005903751F0A13F955C1DD050CE10ADDFE981C8FC24`,
  `.sig` 444 B, `version:0.1.3`, key id `09D0D3145E5E52B3`; основная и global
  подписи проверены — valid.
- `latest.json` 1 491 B; GitHub Release `v0.1.3` (latest) с установщиком и
  манифестом; живой endpoint вернул HTTP 200, version `0.1.3`, подпись
  совпала с `.sig`, скачанный `.exe` совпал по размеру и SHA-256.
- Живая dry-run проверка обновления 0.1.2 → 0.1.3 (обнаружение, скачивание и
  проверка подписи без установки) пройдена 2026-12-20 — см.
  [VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md);
  полный E2E (реальная установка 0.1.3 через updater) не выполнялся.

### Публикация v0.1.4 (2026-12-20)

- Исправления overlay (см.
  [FIX-OVERLAY-GEMINI-2026-12-20.md](FIX-OVERLAY-GEMINI-2026-12-20.md)):
  бандл выполняется только в top frame (нет лишнего бейджа с «—» в iframe
  настроек), Trusted Types политика для `srcdoc` на Gemini (кнопка «Настройки
  и экспорт» открывает overlay); версия 0.1.4 (`3b5f483`, коммиты
  `b7cddc7`/`3b5f483`).
- Владелец собрал подписанный установщик с production-ключом (пароль вводился
  скрыто; первая попытка упала из-за пути вместо base64-содержимого ключа в
  `TAURI_SIGNING_PRIVATE_KEY`, повтор с содержимым файла успешен):
  `AI Context Hub_0.1.4_x64-setup.exe` 2 213 328 B / SHA-256
  `AE12FF8B1166F1A144087ABD3EC49858CBC444D861F8C2DF71098170E0E90B97`,
  `.sig` 444 B, `version:0.1.4`, key id `09D0D3145E5E52B3`; основная и global
  подписи проверены — valid.
- `latest.json` 1 506 B; GitHub Release `v0.1.4` (latest) с установщиком и
  манифестом; живой endpoint вернул HTTP 200, version `0.1.4`, подпись
  совпала с `.sig`, скачанный `.exe` совпал по размеру и SHA-256.
- Живая dry-run проверка обновления 0.1.3 → 0.1.4 (обнаружение, скачивание и
  проверка подписи без установки) пройдена 2026-12-20 — см.
  [VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md);
  полный E2E (реальная установка 0.1.4 через updater) не выполнялся.

### Публикация v0.1.5 (2026-12-23)

- Реализовано автосворачивание цепочек рассуждений DeepSeek (см.
  [DEEPSEEK-THINK-COLLAPSE-2026-12-23.md](DEEPSEEK-THINK-COLLAPSE-2026-12-23.md)):
  `pake-think-collapse` в hub-бандле, нативный клик по заголовку, ручное
  раскрытие не трогается; версия 0.1.5 (`71cc757`, коммиты
  `355583e`/`71cc757`).
- Владелец собрал подписанный установщик с production-ключом (пароль вводился
  скрыто, ключ передан содержимым файла):
  `AI Context Hub_0.1.5_x64-setup.exe` 2 213 861 B / SHA-256
  `2743EF368F0AE02FD91E1FC8EB55DF4BF8873ED1C5DA3058299F47DB8F1971B7`,
  `.sig` 444 B, `version:0.1.5`, key id `09D0D3145E5E52B3`; основная и global
  подписи проверены — valid.
- `latest.json` 1 471 B; GitHub Release `v0.1.5` (latest) с установщиком и
  манифестом; живой endpoint вернул HTTP 200, version `0.1.5`, подпись
  совпала с `.sig`, скачанный `.exe` совпал по размеру и SHA-256.
- Живая dry-run проверка обновления 0.1.4 → 0.1.5 (обнаружение, скачивание и
  проверка подписи без установки) пройдена 2026-12-23 — см.
  [VERIFY-AUTO-UPDATE-2026-12-20.md](VERIFY-AUTO-UPDATE-2026-12-20.md);
  полный E2E (реальная установка 0.1.5 через updater) не выполнялся.

## Ограничения

- **Windows-only:** NSIS, WebView2 и Windows-ветка установки updater;
  MSI, ARM64 и другие ОС не настраивались и не проверялись.
- **Опубликованный канал:** GitHub Release `v0.1.5` с `latest.json` и
  установщиком доступен через
  `https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`;
  живой endpoint, подпись и ассеты проверены 2026-12-23 (предыдущие проверки —
  2026-12-20 для v0.1.4/v0.1.3/v0.1.2, 2026-12-19 и 2026-12-15). Офлайн-запуск
  не ломается (ошибка автопроверки тихая, ручная — `Update failed`).
- **Нет Authenticode:** production minisign-ключ настроен и проверен;
  подпись Tauri/minisign защищает целостность и подлинность обновления, но
  установщик не подписан сертификатом Windows, поэтому SmartScreen может
  предупреждать при первой установке. Кода подписи Authenticode и MSI нет.
- **Версия и тег:** текущий опубликованный релиз — `v0.1.5` (tag `v0.1.5` →
  `71cc757`), версия в репозитории — `0.1.5`; предыдущие `v0.1.4` (tag
  `v0.1.4` → `3b5f483`), `v0.1.3` (tag `v0.1.3` → `3635c8b`), `v0.1.2` (tag
  `v0.1.2` → `d6f74ac`), `v0.1.1` (tag `v0.1.1` → `621c60d`) и `v0.1.0` (tag
  `v0.1.0` → `4edaae4`) остаются доступными. Следующий bump/тег/релиз — только
  по прямой команде.
- **Автопроверка** выполняется один раз при старте панели (через 2.5 с) и
  вручную; периодического опроса, каналов beta/stable и staged rollout нет.
- **Прогресс** идёт только в `hubbar`; окно настроек этапа A не менялось.
- **Тесты:** `cargo test --lib` — 11 unit-тестов (semver-сравнение,
  прогресс, список локальных вызывающих, безопасность основного конфига,
  локальность тестового overlay); E2E — ручной CDP-сценарий, в репозиторий
  не входит.
- **Сборка с `createUpdaterArtifacts: true`** требует signing env; без ключа
  `tauri build` завершится ошибкой на подписи (для локальной сборки —
  `--no-sign` или `--no-bundle`, если установщик не нужен).
- На этой машине `cargo` может требовать `CARGO_HTTP_CHECK_REVOKE=false` из-за
  недоступной проверки отзыва Schannel (особенность окружения, не проекта).
- `npm run check` перегенерирует `ai-context-monitor/pake-bundle.hub.js`;
  перед коммитом следить за `git status` (известный шум CRLF/LF из
  `SETTINGS-2026-12-14.md`).

## Файлы

- `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` — `tauri-plugin-updater
  2.14.1`, `semver`, `rust-version = 1.90`.
- `src-tauri/tauri.conf.json` — NSIS, updater-артефакты, production pubkey
  (`09D0D3145E5E52B3`), GitHub Releases endpoint, `requireSignedVersion`.
- `src-tauri/tauri.updater-test.conf.json` — локальный тестовый overlay
  (тот же production pubkey, `127.0.0.1:8790`).
- `src-tauri/src/lib.rs` — регистрация плагина, `UpdateState`,
  `hub_check_update`, `hub_download_install_update`, unit-тесты.
- `src-tauri/gen/schemas/*` — обновлённые сгенерированные схемы ACL.
- `ui/index.html` — кнопка/статус обновления и подтверждение установки.
- `tools/make-latest-json.mjs` — генератор `latest.json`.
- `docs/VERIFY-AUTO-UPDATE-2026-12-14.md` — первая локальная проверка
  (dev/test-ключ).
- `docs/VERIFY-AUTO-UPDATE-2026-12-15.md` — локальная проверка
  production-ключа.
- `docs/VERIFY-AUTO-UPDATE-2026-12-19.md` — сборка, подпись, публикация и
  живая проверка v0.1.1 (новая иконка).
