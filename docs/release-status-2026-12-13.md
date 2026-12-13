# Состояние релиза и чек-лист store

Дата: 2026-12-13. Ветка: `arena/b1f16c44-smartmaktab`. Это фактическое состояние, а не
план. Ничего из перечисленного ниже в этом изменении не публиковалось.

## 1. Что уже выпущено

| Артефакт | Где | Подпись |
|---|---|---|
| `SmartMaktab-1.0.0-Windows-Setup-UNSIGNED.exe` | Releases, тег `windows-unsigned-v1.0.0` | **без цифровой подписи** (Windows/NSIS, статус `NotSigned` проверяется в workflow) |
| `SmartMaktab-1.0.0-Windows-x64-UNSIGNED.exe` | там же | без подписи |
| `SmartMaktab-1.0.0-Windows-ia32-UNSIGNED.exe` | там же | без подписи |
| `SmartMaktab-1.0.0-Web.zip` + `.sig` | там же | **Ed25519, подписано** (`OFFLINE_WEB_SIGNING_KEY_BASE64`) |
| `SHA256SUMS.txt` | там же | контрольные суммы всех файлов |

Проверено 2026-12-13: релиз содержит все шесть файлов; `Web.sig` имеет размер 296 байт,
то есть подпись реально создана. Проверить подпись закреплённым ключом из этой песочницы
не удалось: скачивание ассетов идёт через `release-assets.githubusercontent.com`, который
не входит в разрешённые хосты песочницы. Проверка подписи на Windows с закреплённым
`packagePublicKey` остаётся за рабочей машиной.

## 2. Ключи

- `native/windows/offline-trust.cjs`: package key `c355c76c…0b8a`, grant key `12df8b8c…4f9d`
  (SHA-256 от SPKI DER). Оба Ed25519, ключи разные.
- `shared/offline-trust.mjs`: тот же grant key.
- Grant key сверен с секретом `OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64` в production —
  совпадает.
- Приватные ключи в репозитории отсутствуют. `OFFLINE_WEB_SIGNING_KEY_BASE64` живёт только
  в GitHub secrets.

## 3. Android (APK/AAB)

- `signed-release.yml` собирает **APK или AAB** (`format: APK|AAB`) и проверяет подпись
  (`apksigner` / `jarsigner` + `keytool`), сверяя отпечаток с `vars.ANDROID_CERT_SHA256`.
- `versionCode` задаётся вручную при запуске; для Google Play его нужно увеличивать при
  каждой загрузке.
- Сборки 2026-12-13 в Releases **нет**: APK/AAB в этом изменении не собирались.
- Для Google Play нужен именно **AAB**, а не APK; workflow это поддерживает.

## 4. Блокеры релиза

1. **Windows EXE не подписан** (`UNSIGNED`). Подпись кода требует сертификата
   (Authenticode), которого у проекта нет. Пока это так, Windows будет показывать
   предупреждение SmartScreen. Это решение владельца продукта, а не технический дефект.
2. **Коды store.** Google Play требует аккаунт разработчика (единоразовый платёж) и
   первую загрузку AAB; Microsoft Store требует аккаунт Partner Center; RuStore —
   отдельную регистрацию. Ни один аккаунт не подключён, поэтому коды store получить
   нельзя. Коды вида `ANDROID_CERT_SHA256` и keystore уже предусмотрены в CI — не хватает
   только самих аккаунтов.
3. **Физическая проверка.** Установка на реальный Android и реальный Windows, USB-перенос
   документов и офлайн-перезапуск не проверены; это требует устройств.

## 5. Что можно проверить без владельца продукта

```sh
# синтаксис и юнит-тесты релизной обвязки
npm test

# предполётная проверка ключей Android (нужны секреты в окружении)
python3 scripts/android-release.py preflight
```

Запуск `signed-release.yml` и `unsigned-windows-distribution.yml` — это публикация,
поэтому в этом изменении они не запускались.
