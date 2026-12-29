# IncomeCheck

Личный трекер фактического дохода, ожидаемых выплат, должников, клиентов и регулярных расходников с pure OLED интерфейсом (`#000000`), офлайн-очередью и нативным Android-приложением.

- **Лицензия:** GNU AGPL v3.0 ([LICENSE](LICENSE))
- **Приватность по умолчанию:** ноль Google OAuth, ноль Firebase, ноль рекламных SDK и сторонних трекеров. Все данные лежат в вашем SQLite.

## Что умеет

- **Фактический доход за месяц** отдельно от ожидаемых выплат (`WAITING FOR PAYMENT`) и обязательных расходников (`EXPENSES`).
- **Частичные оплаты с `Undo`:** частичный возврат долга сразу зачисляется в текущий доход без двойного учета при закрытии остатка.
- **База клиентов и контактов:** хранение телефона, Telegram и заметки, быстрые кнопки `"Позвонить"`, `"Telegram"` и `"Напомнить"` на карточке долга. На Android выбор одного контакта работает через системный `ACTION_PICK` с предварительным дисклеймером и без широкого разрешения `READ_CONTACTS`.
- **Офлайн-режим и синхронизация:** локальный кэш и идемпотентная очередь `POST /api/sync/batch` с изоляцией по `userId`.
- **Безопасный вход:** логин и пароль (`scrypt`), WebAuthn / Passkeys, опциональный Telegram Login Widget (`HMAC-SHA256`) и локальный 4-значный PIN (`PBKDF2-SHA256`).
- **Универсальный импорт из любых банков через ИИ:** Сбер, Т-Банк, Альфа-Банк, ВТБ, Ozon и др. по протоколу `Proposal -> Confirm + Undo` ([IMPORT_WITH_AI.md](IMPORT_WITH_AI.md)).
- **Анонимная метрика без слежки:** агрегированные счетчики версий и событий без IP, `user_id`, имен и сумм + тумблер отключения в Настройках.

## Стек

- **Frontend / PWA / Android:** React 19, TypeScript, Vite, Motion, Vaul, Lucide React, `@fontsource/manrope`, Capacitor 7 (Android API 36, R8, `direct` и `play` сборки).
- **Backend:** Node.js 22+/24+ (встроенный `node:sqlite`), Hono 4, Zod 4, `@simplewebauthn/server`.

## Быстрый старт (Self-hosted)

Для собственного сервера можно включить `SELF_HOSTED_FULL_ACCESS=true` - все функции будут открыты без ограничений тарифа.

```bash
npm install
npm run build
npm run build:server
```

Создайте `.env` (не коммитьте его в Git):

```env
HOST=127.0.0.1
PORT=3001
NODE_ENV=production
INCOMECHECK_DB_PATH=/var/lib/incomecheck/incomecheck.db
PUBLIC_ORIGIN=https://income.example.com
REGISTRATION_MODE=invite
TRUST_PROXY=true
SELF_HOSTED_FULL_ACCESS=true
```

Запуск:

```bash
node dist-server/index.js
```

Разработка локально (web `:5173`, api `:3001`):

```bash
npm run dev
```

Проверка типов и тесты:

```bash
npm run typecheck
npm test
```

Сжатый бэкап базы данных (`.sqlite.gz` через `VACUUM INTO`):

```bash
npm run backup:db
```

## Документация

- [IMPORT_WITH_AI.md](IMPORT_WITH_AI.md) - универсальный импорт банковских выписок через ИИ и CLI (`skills/bank-import/SKILL.md`)
- [SECURITY_ANTI_ABUSE.md](SECURITY_ANTI_ABUSE.md) - защита от DDoS, брутфорса, лимиты тела запроса, квоты и hardening сервера
- [MONETIZATION.md](MONETIZATION.md) - модель Open-Core (`Free` / `Pro` / `Owner & Self-hosted`), ключи активации
- [DESIGN.md](DESIGN.md) - дизайн-система Aura Dark (OLED `#000000`, скругления `38-40px`, типографика, градиенты)
- [ANDROID_APK_PLAN.md](ANDROID_APK_PLAN.md) - архитектура Capacitor Android (`direct` APK и `play` AAB)
- [ROADMAP.md](ROADMAP.md) - история версий и план релизов
