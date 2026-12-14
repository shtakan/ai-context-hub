# Автообновление AI Context Hub — 2026-12-14

Статус: **реализовано и проверено локально; ничего не опубликовано**.
В `tauri.conf.json` стоит **dev/test pubkey** (приватный ключ удалён после
проверки) и **HTTPS-заглушка** канала. Перед реальным релизом владелец должен
заменить ключ и URL канала; подробности — в разделах ниже и в
[VERIFY-AUTO-UPDATE-2026-12-14.md](VERIFY-AUTO-UPDATE-2026-12-14.md).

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
    `bundle.windows.nsis.installMode: "currentUser"` — установщик NSIS на
    пользователя, без admin и без `C:\Program Files`.
  - `plugins.updater`: `pubkey` (dev/test, см. ниже), `endpoints`:
    `["https://updates.example.invalid/ai-context-hub/latest.json"]`,
    `requireSignedVersion: true`. Опасных флагов
    (`dangerousInsecureTransportProtocol`, `dangerousAcceptInvalidCerts`,
    `dangerousAcceptInvalidHostnames`) и `http://` в основном конфиге нет.
- **Тестовый overlay** `src-tauri/tauri.updater-test.conf.json` — только для
  `tauri build --config ...`: локальный `http://127.0.0.1:8790/latest.json`,
  `dangerousInsecureTransportProtocol: true`, тот же dev pubkey,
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

## Ключи подписи — только dev/test

В `plugins.updater.pubkey` (и в тестовом overlay) сейчас лежит **временный
публичный ключ**:

```text
dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEYyQTMxNUI2Qjc5NzVCMEYKUldRUFc1ZTN0aFdqOHFyS3BWNVljTVZlNEVObmNndFJObGM2SGhjajRxQmJ5TFRGNSs5TWNvMlgK
```

- Ключевая пара сгенерирована 2026-12-14 командой
  `npx tauri signer generate --ci -w C:\Temp\ai-context-hub-updater-test\dev.key`
  (без пароля) **только для локального теста**. Приватный ключ не печатался,
  не коммитился и **удалён после теста** вместе со всем каталогом
  `C:\Temp\ai-context-hub-updater-test` (проверено: каталога нет).
- Публичный ключ — не секрет; он оставлен в конфиге как заглушка. Но это
  **dev/test-ключ**: production-сборка не должна его использовать.
- **Перед реальным релизом владелец должен:**
  1. сгенерировать новую production-ключевую пару с надёжным паролем
     (`npx tauri signer generate -w <путь вне репозитория>`);
  2. приватный ключ и пароль хранить только в защищённом месте/CI-секретах
     (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`);
  3. заменить `plugins.updater.pubkey` на production-pubkey (и в
     `tauri.updater-test.conf.json`, если он остаётся в репозитории);
  4. заменить `plugins.updater.endpoints` на реальный HTTPS-URL канала.
- Пока pubkey не заменён, обновления, подписанные production-ключом, будут
  отклоняться; обновления, подписанные старым dev-ключом, подписать уже
  нельзя (приватный ключ удалён). Старые сборки с dev-pubkey не смогут
  обновиться до сборки с production-pubkey — первый релиз с production-ключом
  ставится вручную.

## Сборка и подпись

Нужны Node.js 22+, Rust ≥ 1.90, WebView2, Tauri CLI 2.12.x. NSIS Tauri CLI
использует из `%LOCALAPPDATA%\tauri\NSIS` (`makensis.exe`).

```powershell
# Версия берётся из src-tauri/tauri.conf.json (сейчас 0.1.0);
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

Канал — статический HTTPS-манифест `latest.json` + установщик. Публикация
**не выполнялась**.

```powershell
node tools/make-latest-json.mjs `
  --version 0.1.1 `
  --notes "What changed" `
  --url "https://<host>/ai-context-hub/AI%20Context%20Hub_0.1.1_x64-setup.exe" `
  --signature-file "src-tauri/target/release/bundle/nsis/AI Context Hub_0.1.1_x64-setup.exe.sig" `
  --out latest.json
```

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

Порядок для владельца (когда будет прямая команда на релиз):

1. Сгенерировать production-ключ, заменить `pubkey` и `endpoints` в
   `src-tauri/tauri.conf.json`; собрать первый релиз и распространить
   установщик вручную (старые сборки не доверяют новому ключу).
2. Для следующей версии поднять версию, собрать с signing env, получить
   `.exe` и `.sig`.
3. Сгенерировать `latest.json`, выложить установщик и манифест на HTTPS
   (GitHub Releases / GitHub Pages / статический хостинг). URL в манифесте
   должен быть прямым HTTPS-URL на артефакт.
4. Проверить обновление на чистой копии предыдущей версии.
5. Не публиковать теги/релизы без прямой команды. Понижение версии
   (`allowDowngrades`) выключено; откат — только выпуском более высокой
   версии со старым кодом.

## Локальная проверка

Полный протокол и цифры — в
[VERIFY-AUTO-UPDATE-2026-12-14.md](VERIFY-AUTO-UPDATE-2026-12-14.md).
Кратко:

- собран тестовый установщик 0.1.1 (`2 136 886 B`) с overlay и подписью
  временным ключом (trusted comment `version:0.1.1`);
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

## Ограничения

- **Windows-only:** NSIS, WebView2 и Windows-ветка установки updater;
  MSI, ARM64 и другие ОС не настраивались и не проверялись.
- **Нет опубликованного канала:** endpoint — заглушка
  `https://updates.example.invalid/...`; в обычной сборке проверка обновления
  будет завершаться ошибкой (тихо при автопроверке, `Update failed` при
  ручной), пока владелец не укажет реальный HTTPS-URL. Офлайн-запуск не
  ломается.
- **Нет production-ключа и Authenticode:** подпись Tauri/minisign защищает
  целостность и подлинность обновления, но установщик не подписан
  сертификатом Windows, поэтому SmartScreen может предупреждать при первой
  установке. Кода подписи Authenticode и MSI нет.
- **Нет публикации/тегов/бампа версии:** версия остаётся `0.1.0`; тестовый
  0.1.1 собирался только через временный overlay `{"version":"0.1.1"}` в
  `C:\Temp` (удалён).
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
- `src-tauri/tauri.conf.json` — NSIS, updater-артефакты, dev pubkey,
  HTTPS-заглушка, `requireSignedVersion`.
- `src-tauri/tauri.updater-test.conf.json` — локальный тестовый overlay.
- `src-tauri/src/lib.rs` — регистрация плагина, `UpdateState`,
  `hub_check_update`, `hub_download_install_update`, unit-тесты.
- `src-tauri/gen/schemas/*` — обновлённые сгенерированные схемы ACL.
- `ui/index.html` — кнопка/статус обновления и подтверждение установки.
- `tools/make-latest-json.mjs` — генератор `latest.json`.
- `docs/VERIFY-AUTO-UPDATE-2026-12-14.md` — протокол и результаты проверки.
