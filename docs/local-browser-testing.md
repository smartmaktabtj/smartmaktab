# Локальная проверка интерфейса и браузерные тесты

Это рецепт для машины, где `npx playwright install` не может скачать браузер
(в песочницах Arena и на части закрытых серверов хост `playwright.azureedge.net`
недоступен). Он не заменяет CI: там браузер ставится штатно.

## 1. Node, зависимости, предпросмотр

```sh
npm ci --no-audit --no-fund
python3 scripts/build_startup.py        # только если менялись исходники страниц
python3 scripts/preview.py --port 4180 --host 0.0.0.0
```

`tests/helpers/launch.mjs` берёт браузер из двух переменных. Если они не заданы,
используется браузер, установленный Playwright.

## 2. Браузер без `playwright install`

Готовый Chromium для Amazon Linux 2023 публикует пакет `@sparticuz/chromium`
(лицензия MIT). Он скачивается из npm и распаковывается локально:

```sh
cd /tmp
npm pack @sparticuz/chromium@latest
mkdir -p sparticuz && tar -xzf sparticuz-chromium-*.tgz -C sparticuz

python3 -m pip install --break-system-packages --user brotli
python3 - <<'PY'
import brotli
for name in ('al2023.tar', 'chromium', 'swiftshader.tar'):
    with open(f'/tmp/sparticuz/package/bin/{name}.br', 'rb') as f:
        data = brotli.decompress(f.read())
    with open(f'/tmp/{name}', 'wb') as g:
        g.write(data)
PY

mkdir -p /tmp/al2023 /tmp/swiftshader
tar -xf /tmp/al2023.tar -C /tmp/al2023
tar -xf /tmp/swiftshader.tar -C /tmp/swiftshader
chmod +x /tmp/chromium
```

Проверка:

```sh
LD_LIBRARY_PATH=/tmp/al2023/lib /tmp/chromium --version
```

## 3. Запуск тестов

```sh
export SM_CHROMIUM_EXECUTABLE=/tmp/chromium
export SM_CHROMIUM_LD_LIBRARY_PATH=/tmp/al2023/lib

npm test                                              # модульные и БД
node --test tests/design-v5.browser.mjs               # один набор
node --test tests/design-v5.browser.mjs tests/ordered-fixes.browser.mjs
```

`LD_LIBRARY_PATH` нужен только для системных библиотек (`libnspr4` и другие из
`al2023.tar`). Без него браузер не запускается.

## 4. Что этот рецепт не проверяет

- Настоящий Windows EXE, APK и физические устройства.
- Рабочую базу Supabase: браузерные тесты подменяют сервер
  (`tests/onboarding-fixtures.mjs`) и не пишут в production.
- Платежи, реальный AI и внешние каталоги книг.

## 5. Скриншоты

Тесты кладут снимки в `.cache/` (исключён из Git). Это диагностика, не
поставка.
