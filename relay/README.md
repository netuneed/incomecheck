# Telegram Bot Relay для IncomeCheck

Легкий двусторонний прокси без зависимостей (`relay/telegram-relay-worker.js`) на случай, если сервер не имеет прямого доступа к `https://api.telegram.org`.

Файл написан на чистом Web Fetch API и работает без сборки сразу на двух бесплатных платформах:
- **Cloudflare Workers** (100 000 запросов/день бесплатно, ~180 мс с VPS)
- **Deno Deploy** (1 000 000 запросов/месяц бесплатно, ~220 мс с VPS)

## Что умеет релей

1. `POST /webhook` - обязательно проверяет `X-Telegram-Bot-Api-Secret-Token` по `TELEGRAM_WEBHOOK_SECRET` (если секрет не задан, возвращает `403`), пробрасывает обновления на `VPS_WEBHOOK_URL` и возвращает inline-ответ сервера обратно Telegram. При недоступности VPS отдает `502`/`504`, чтобы Telegram сам повторил доставку.
2. `POST /bot<TOKEN>/<METHOD>` (и `GET` только для `getMe`, `getWebhookInfo`, `getUpdates`) - проверяет `X-Relay-Secret` через constant-time SHA-256 сравнение, ограничивает методы (`sendMessage`, `answerCallbackQuery`, `editMessageText`, `getUpdates`, `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getMe`), ограничивает размер тела (`256 KB` по UTF-8 байтам) и `timeout` для `getUpdates` (`0..25` сек), и проксирует вызов в `https://api.telegram.org`.
3. **Прямой long-polling без буфера в памяти (для Cloudflare Workers)** - если входящий HTTPS от Cloudflare к VPS недоступен, используйте `TELEGRAM_BOT_MODE=poll` на VPS и вызовите `deleteWebhook` один раз. Тогда сервер опрашивает `POST /bot<TOKEN>/getUpdates` напрямую через релей в `api.telegram.org` (полностью stateless).
4. **Не включайте `RELAY_BUFFER_MODE=true` в Cloudflare Workers** - Workers запускаются в распределенных stateless isolate без общей памяти, поэтому in-memory буфер подходит только для локальных/однопроцессных тестов.

## Развертывание за 2 минуты

### Вариант A: Cloudflare Workers (режим `webhook` - основной)
1. Создайте новый Worker в панели Cloudflare и вставьте содержимое `relay/telegram-relay-worker.js`.
2. В **Settings -> Variables and Secrets** задайте переменные (тип **Secret** для секретов):
   - `RELAY_SECRET` (Secret, обязательно) - случайная строка (`openssl rand -hex 32`), совпадает с `TELEGRAM_RELAY_SECRET` на VPS
   - `TELEGRAM_WEBHOOK_SECRET` (Secret, обязательно для `/webhook`) - тот же секрет, что и на сервере IncomeCheck
   - `VPS_WEBHOOK_URL` (Text или Secret, обязательно для `/webhook`) - `https://<YOUR_DOMAIN>/api/telegram/webhook`
   - `RELAY_BUFFER_MODE` - **НЕ задавать** (оставить пустым)
3. Нажмите **Deploy** и проверьте `GET https://<your-worker>.workers.dev/health`.

### Вариант B: Cloudflare Workers (режим `poll` - если входящий HTTPS до VPS недоступен)
1. В **Settings -> Variables and Secrets** задайте только:
   - `RELAY_SECRET` (Secret, обязательно)
   - `TELEGRAM_WEBHOOK_SECRET`, `VPS_WEBHOOK_URL`, `RELAY_BUFFER_MODE` не задавайте (`/webhook` останется закрытым с `403`).
2. Один раз удалите webhook через `deleteWebhook` (команда ниже) и включите `TELEGRAM_BOT_MODE=poll` на VPS.

### Вариант C: Deno Deploy
1. Создайте проект в Deno Deploy, укажите точку входа `relay/telegram-relay-worker.js` (скрипт сам вызывает `Deno.serve`).
2. Задайте те же переменные (`RELAY_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `VPS_WEBHOOK_URL`).
3. Проверьте `GET https://<your-project>.deno.dev/health`.

## Подключение на сервере IncomeCheck

Добавьте в env-файл сервера (права `0600`):

```env
TELEGRAM_API_BASE_URL=https://<your-relay-host>
TELEGRAM_RELAY_SECRET=<тот же RELAY_SECRET>
# Режим по умолчанию: webhook. Для long-polling через релей укажите poll:
TELEGRAM_BOT_MODE=webhook
```

### Регистрация webhook (если `TELEGRAM_BOT_MODE=webhook`)

Выполните с сервера (или локально) один раз:

```bash
curl -sS -X POST "https://<your-relay-host>/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -H "X-Relay-Secret: ${TELEGRAM_RELAY_SECRET}" \
  -d "{\"url\":\"https://<your-relay-host>/webhook\",\"secret_token\":\"${TELEGRAM_WEBHOOK_SECRET}\",\"allowed_updates\":[\"message\",\"callback_query\"]}"
```

### Переключение на `poll` (если входящий webhook недоступен)

Удалите webhook и включите `TELEGRAM_BOT_MODE=poll` в env-файле сервера:

```bash
curl -sS -X POST "https://<your-relay-host>/bot${TELEGRAM_BOT_TOKEN}/deleteWebhook" \
  -H "Content-Type: application/json" \
  -H "X-Relay-Secret: ${TELEGRAM_RELAY_SECRET}" \
  -d "{}"
```

После перезапуска `incomecheck.service` сервер будет сам опрашивать `getUpdates` через `TELEGRAM_API_BASE_URL` с заголовком `X-Relay-Secret` и отвечать пользователю через тот же релей.
