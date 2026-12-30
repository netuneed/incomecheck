# Telegram Bot Relay для IncomeCheck

Легкий двусторонний прокси без зависимостей (`relay/telegram-relay-worker.js`) на случай, если сервер не имеет прямого доступа к `https://api.telegram.org`.

Файл написан на чистом Web Fetch API и работает без сборки сразу на двух бесплатных платформах:
- **Cloudflare Workers** (100 000 запросов/день бесплатно, ~180 мс с VPS)
- **Deno Deploy** (1 000 000 запросов/месяц бесплатно, ~220 мс с VPS)

## Что умеет релей

1. `POST /webhook` - принимает обновления от Telegram, сохраняет заголовок `X-Telegram-Bot-Api-Secret-Token` и пробрасывает их на ваш сервер (`VPS_WEBHOOK_URL`), возвращая inline-ответ сервера обратно Telegram.
2. `POST /bot<TOKEN>/<METHOD>` - проверяет заголовок `X-Relay-Secret` (constant-time comparison), ограничивает список методов (`sendMessage`, `answerCallbackQuery`, `editMessageText`, `getUpdates`, `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getMe`) и проксирует вызов в `https://api.telegram.org`.
3. **Запасной режим буфера / polling (`RELAY_BUFFER_MODE=true`)** - если входящий HTTPS от релея к вашему VPS не проходит, релей складывает входящие `/webhook`-обновления в кольцевой буфер, а сервер IncomeCheck в режиме `TELEGRAM_BOT_MODE=poll` забирает их через `POST /bot<TOKEN>/getUpdates`. В режиме `poll` также работает прямой `getUpdates` через `api.telegram.org` (достаточно удалить webhook через `deleteWebhook`).

## Развертывание за 2 минуты

### Вариант A: Cloudflare Workers
1. Создайте новый Worker в панели Cloudflare и вставьте содержимое `relay/telegram-relay-worker.js`.
2. В **Settings -> Variables and Secrets** задайте секреты:
   - `RELAY_SECRET` - случайная строка (например, `openssl rand -hex 32`)
   - `VPS_WEBHOOK_URL` - `https://<YOUR_DOMAIN>/api/telegram/webhook`
   - `TELEGRAM_WEBHOOK_SECRET` - тот же секрет, что и на сервере IncomeCheck
   - (опционально) `RELAY_BUFFER_MODE=true`, если входящий HTTPS до VPS недоступен
3. Нажмите **Deploy** и проверьте `GET https://<your-worker>.workers.dev/health`.

### Вариант B: Deno Deploy
1. Создайте проект в Deno Deploy, укажите точку входа `relay/telegram-relay-worker.js` (скрипт сам вызывает `Deno.serve`).
2. Задайте те же переменные окружения (`RELAY_SECRET`, `VPS_WEBHOOK_URL`, `TELEGRAM_WEBHOOK_SECRET`).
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
