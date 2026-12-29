---
name: bank-import
description: Универсальный импорт и сверка операций из любых банков (Сбер, Т-Банк, Альфа-Банк, ВТБ, Ozon Банк и др.) в IncomeCheck через CLI/API с поддержкой клиентов (phone/telegram) строго по протоколу Proposal -> Confirm + Undo.
---

# bank-import (Универсальный импорт из банков в IncomeCheck)

Скилл переводит банковскую выписку (CSV, TSV, JSON или таблицу из открытой вкладки интернет-банка) и разговорные заметки в аккуратные записи `IncomeCheck` без слепого импорта и без передачи данных на сторонние серверы.

## Жесткие правила безопасности

1. **Никаких логинов, паролей, СМС-кодов, номеров карт и CVV в чат.** Пользователь сам открывает интернет-банк или экспортирует выписку (CSV/TSV/JSON) и удаляет лишние реквизиты.
2. **Только протокол `Proposal -> Confirm + Undo`**:
   - Никогда не записывай операции в базу сразу.
   - Сначала запусти `reconcile-preview` и покажи компактную таблицу: что закроет ожидания, что пойдет как чистая доля передержки (`Net`), какие контакты (`phone`/`telegram`) прикрепятся к клиентам, что проигнорируется и что требует решения.
   - Вызывай `reconcile-apply` только после явного подтверждения пользователя.
   - После применения всегда сообщай `actionId` и команду отката (`undo`).
3. **Фильтрация сырого оборота**:
   - `SELF_TRANSFER` (переводы себе между банками и счетами) -> игнорировать.
   - `SPLIT_PASSTHROUGH` (групповой перевод на нескольких человек, например `+20 000 ₽` и следом `-13 500 ₽` / `-1 500 ₽` коллегам) -> учитывать только чистую долю (`Net`).
   - `WORK_INCOME` -> закрывать открытые ожидания `pending` или добавлять подтвержденный доход.
   - `PERSONAL` -> не смешивать с рабочим доходом.
   - `EXPENSE_PAYMENT` -> отмечать оплаченным соответствующий расходник за месяц операции.

## Авторизация CLI

Создай персональный API-ключ в Настройках (`Ключ для CLI / AI`) и передай его через переменную окружения:

```powershell
$env:INCOMECHECK_API_URL = "https://your-server.example"
$env:INCOMECHECK_API_TOKEN = "ic_..."
```

Для локального запуска `INCOMECHECK_API_URL` по умолчанию `http://127.0.0.1:3001`.

## Единый формат операций (JSON / CSV / TSV)

Подходит для Сбера, Т-Банка, Альфа-Банка, ВТБ, Ozon Банка и любого другого банка.

### JSON

```json
[
  {
    "date": "2026-12-24",
    "amount": 12000,
    "direction": "in",
    "title": "Клиент А",
    "subtitle": "Перевод по СБП",
    "message": "Оплата этапа",
    "phone": "+7 999 000-01-01",
    "telegram": "client_alpha"
  },
  {
    "date": "2026-12-24",
    "amount": 20000,
    "direction": "in",
    "title": "Коллега В.",
    "subtitle": "Пополнение",
    "message": "На всех"
  },
  {
    "date": "2026-12-24",
    "amount": -15000,
    "direction": "out",
    "title": "Коллега Г.",
    "subtitle": "Перевод по телефону"
  },
  {
    "date": "2026-12-25",
    "amount": -890,
    "direction": "out",
    "title": "Хостинг",
    "subtitle": "Оплата услуг"
  }
]
```

### CSV / TSV

Разделитель определяется автоматически (`,` / `;` / табуляция), первая строка - заголовки:

```csv
date,amount,direction,title,subtitle,message,phone,telegram
2026-12-24,12000,in,Клиент А,Перевод по СБП,Оплата этапа,+7 999 000-01-01,client_alpha
2026-12-25,-890,out,Хостинг,Оплата услуг,,,
```

## Пошаговый сценарий сверки

### 1. При необходимости проверь открытые ожидания и клиентов

```powershell
npm.cmd run cli -- list-pending
npm.cmd run cli -- clients list
```

### 2. Предпросмотр (`reconcile-preview`)

```powershell
npm.cmd run cli -- reconcile-preview --file operations.json --month 2026-12
# или напрямую из CSV/TSV:
npm.cmd run cli -- reconcile-preview --file statement.csv --month 2026-12
```

API вернет `proposalId`, `summary` и `items` с классификацией, расчетом `netAmount` и сопоставленными клиентами (`matchedClientId`, `phone`, `telegram`).

### 3. Подтверждение и применение (`reconcile-apply`)

Покажи пользователю список действий. После подтверждения примени весь `proposalId` или выбранные пункты:

```powershell
npm.cmd run cli -- reconcile-apply --proposal <proposalId>
# выборочно:
npm.cmd run cli -- reconcile-apply --proposal <proposalId> --approve item1,item2
```

Если в операции указаны `phone` или `telegram`, клиент автоматически обновится или создастся в таблице `clients` и привяжется к записи.

### 4. Откат одной командой (`undo`)

```powershell
npm.cmd run cli -- undo --id <actionId>
```

## Быстрые команды CLI для клиентов и записей

```powershell
# Клиенты
npm.cmd run cli -- clients add --name "Клиент А" --phone "+7 999 000-01-01" --telegram "client_alpha" --note "Постоянный проект"
npm.cmd run cli -- clients list --q "Клиент"
npm.cmd run cli -- clients update --id <clientId> --telegram "new_handle"
npm.cmd run cli -- clients delete --id <clientId>

# Записи с привязкой к клиенту
npm.cmd run cli -- add-entry --amount 5000 --source "Долг" --client "Клиент А" --status pending --expected 2026-12-30
npm.cmd run cli -- add-entry --hours 8 --rate 500 --source "Подработка" --sender "Студия Север" --status pending
npm.cmd run cli -- partial-pay --id <entryId> --amount 2000
npm.cmd run cli -- mark-received --id <entryId>

# Правила классификации отправителей
npm.cmd run cli -- rules add --sender "Клиент А" --role work --source "Проект"
npm.cmd run cli -- rules add --sender "Коллега В." --role colleague_split --source "Проект"
npm.cmd run cli -- rules add --sender "Личный контакт" --role personal
```
