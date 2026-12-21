# Spotify Track Review v1.2

[![Поддержать проект](https://img.shields.io/badge/Donate-Поддержать-ff5b5b)](https://web.tribute.tg/d/WxQ) [![Telegram](https://img.shields.io/badge/Telegram-@Kochan29k-26A5E4?logo=telegram&logoColor=white)](https://t.me/Kochan29k)

Локальный чеккер для ручной проверки соответствий между аудиозаменами и треками Spotify. Работает прямо в браузере, без сборки и сервера, хранит прогресс в локальном хранилище браузера и не изменяет данные сторонних проектов.

## Возможности

- импорт очереди AntiCensor в JSONL-формате `spotify-track-review-queue` v1 и старых JSON/JSONL (`review.jsonl`);
- воспроизведение аудиозамены и карточки из общей базы FkCensorData;
- поиск по очереди и фильтры по статусам, включая «Не проверено»;
- решения по выбранному Spotify-кандидату: «Подтвердить», «Отклонить кандидата», «Спорно»;
- несколько подтверждённых Spotify ID для одной записи и добавление трека вручную;
- отдельное решение «Нет трека в Spotify» и пропуск без сохранения решения;
- экспорт и импорт решений `spotify-track-review-decisions.jsonl` по контракту AntiCensor v1: идемпотентность, `supersedes_decision_id`, диагностика конфликтов;
- пометка решений, которым нужна повторная проверка после изменения URL замены;
- диагностические карточки AntiCensor: `diagnostics`, `diagnostics_fallback`, `recheck_required`, в том числе массивом строк;
- сверка прежних решений по `source_id` и `replacement_url`, когда `queue_id` изменился;
- прежние решения сохраняются и показываются как «прежнее решение», без автоматической конвертации;
- PowerShell-чеккер Spotify API для подготовки очереди кандидатов.

## Запуск

1. Скачайте или распакуйте релиз.
2. Откройте `index.html` в современном браузере (Chrome, Edge, Firefox).
3. «Импорт JSON» → выберите очередь `anticensor-track-review-queue-*.jsonl` или `review.jsonl`.
4. Сверьте замену и кандидатов, примите решения.
5. При необходимости экспортируйте решения в JSONL для AntiCensor.

Для проверки интерфейса подойдёт `examples/demo-audit.json`: ссылки в нём демонстрационные.

## Скриншоты

![Очередь проверки и прогресс](screenshots/review-overview.jpeg)

![Кандидаты и решения по выбранному Spotify ID](screenshots/review-candidates.jpeg)

![Диагностическая карточка AntiCensor](screenshots/review-diagnostics.jpeg)

![Решение «Нет трека в Spotify»](screenshots/review-no-match.jpeg)

## Связь с AntiCensor

Track Review — ручной этап обработки очереди AntiCensor. Расширение AntiCensor подбирает аудиозамену и использует подтверждённые пары Spotify ID ↔ ID записи базы. Track Review не вызывает Spotify API, не пишет в `data/spotify-matches.json` и не применяет решения автоматически.

**Обмен данными — по каноническому контракту** [`docs/integration-contract.md`](https://github.com/Kochan29k/spotify-anticensor-addons/blob/main/docs/integration-contract.md) (approved v1). Если локальная документация расходится с контрактом, приоритет у файла AntiCensor.

Поток:

1. AntiCensor выгружает очередь `spotify-track-review-queue` v1: полную или диагностическую.
2. Track Review импортирует очередь, проверяет замену и кандидатов.
3. «Экспорт решений JSONL» создаёт `spotify-track-review-decisions.jsonl` — снимок явных решений.
4. AntiCensor импортирует файл в режиме сверки: показывает предпросмотр и конфликты, применение — только явное и только в локальное хранилище расширения.

Что важно:

- очередь содержит только исходные данные и кандидатов; автоматические оценки и `confidence` — подсказки, а не подтверждение;
- решения по кандидатам относятся к одному Spotify ID (`scope: candidate`), «нет трека в Spotify» — к записи целиком (`scope: source`, пустой `spotify_ids`);
- отсутствие решения в файле ничего не удаляет и не отменяет;
- конфликт «один Spotify ID у разных записей» и изменившийся `replacement_url` не разрешаются молча;
- доступность Spotify хранится отдельно: непроверенная — `unknown`, региональная — `region_unavailable`;
- решения хранятся в `localStorage` браузера и привязаны к профилю и origin.

Форматы не взаимозаменяемы: `spotify-track-review-decisions.jsonl` — формат обмена, а не рабочий файл `data/spotify-matches.json`. Перенос в рабочую базу AntiCensor выполняется отдельно, после сверки ключей и конфликтов.

## Форматы

### Очередь (`spotify-track-review-queue`, JSONL)

Обязательные поля: `schema`, `schema_version: 1`, `record_type: "queue_item"`, `queue_id`, `source_id`, `source_title`, `source_artists`, `replacement_url`, `candidates`. Необязательные: `generated_at`, `source_album`, `source_duration_ms`, `queue_run_id`.

Кандидат: обязательный `spotify_id`; необязательные `spotify_url`, `title`, `artists`, `album`, `duration_ms`, `isrc`, `availability`, `match_signals` (объект или массив строк), `automated_score`.

`queue_id` — идентификатор карточки, `source_id` — ID записи базы (в AntiCensor это `yandex_id`). Для записей каталога AntiCensor использует `ac-<source_id>`, поэтому повторный импорт той же очереди сохраняет решения.

### Решения (`spotify-track-review-decisions`, JSONL)

Обязательные поля: `schema`, `schema_version: 1`, `record_type: "decision"`, `decision_id`, `queue_id`, `source_id`, `replacement_url`, `status`, `scope`, `spotify_ids`, `reviewed_at`. Дополнительные: `reason`, `availability`, `reviewer_note`, `checked_markets`, `supersedes_decision_id`.

- `confirmed` / `rejected` / `ambiguous` — только `scope: candidate`, ровно один Spotify ID;
- `no_spotify_match` — только `scope: source`, `spotify_ids: []`;
- повторный экспорт неизменённого решения сохраняет `decision_id`; изменение статуса создаёт новый ID и указывает прежний в `supersedes_decision_id`.

### Старые форматы

`review.jsonl` API-чеккера, JSON-массив и обёртки `tracks`/`items`/`results`/`audit`/`records` поддерживаются. Статусы прежних версий показываются как «прежнее решение» и не преобразуются в новую модель.

## Экспорт

- **Экспорт решений** — архивный `spotify-track-decisions.json` (полный журнал и `matches`).
- **Экспорт решений JSONL** — контрактный файл для AntiCensor.
- **Экспорт для базы** — `spotify-partner-extension.json`, сгруппированный по `source_id`.

Архивный JSON и расширение базы сохранены для совместимости; для обмена с AntiCensor предпочтителен JSONL. Спорные, конфликтующие и непроверенные пары в положительные связи не попадают.

## API-чеккер Spotify

В репозитории есть переносимый PowerShell-чеккер (`tools/spotify-api-checkup/`). Он читает каталог и таблицу соответствий из локального checkout AntiCensor, ищет кандидатов через Spotify Web API и пишет `review.jsonl` в локальную папку результатов, исключённую из Git. Оценки `high`/`review` — подсказки, а не человеческая проверка.

Нужны Windows PowerShell 5.1 или PowerShell 7, локальные `data/merged.json`, `data/spotify-matches.json` и `.env` с `SPOTIFY_CLIENT_ID` и `SPOTIFY_CLIENT_SECRET`. Секреты не копируйте в репозиторий.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/check.ps1 `
  -AntiCensorPath "C:\path\to\spotify-anticensor-addons" -Limit 30
```

Полный проход — `-All`, рынок — `-Market US`. Импортируйте `review.jsonl` из нужного запуска. Подробности — в [`tools/spotify-api-checkup/README.md`](tools/spotify-api-checkup/README.md).

## Плеер замен FkCensorData

Вкладка «Плеер замены» принимает числовой ID записи, загружает публичный индекс `list_v2.json` проекта FkCensorData и воспроизводит аудио по `tracksStorages`. Индекс кешируется в памяти страницы, ошибки сети и аудио показываются текстом. Плеер не зависит от импортированной очереди и не вызывает Spotify API.

## Реальная база проверки

В `data/` лежит согласованная пара файлов предыдущего аудита: `spotify-review-before.jsonl` (179 записей), `spotify-review-after-decisions.json` (журнал решений), `spotify-review-after-partner-extension.json` (173 записи расширения). Они демонстрируют форматы и не синхронизируются автоматически с текущими базами.

## Хранение данных и приватность

- Решения и выбранный трек хранятся в `localStorage` текущего браузера и origin.
- Смена профиля, браузера или очистка данных сайта может удалить прогресс — экспортируйте решения заранее.
- Локальные JSONL-выгрузки решений (`*-decisions*.jsonl`), результаты чеккера и `.env` исключены из Git.
- Не публикуйте рабочие списки и экспорты без проверки права на публикацию.

## Ограничения

- Spotify API вызывает только PowerShell-чеккер; сам интерфейс его не использует.
- Доступность, версия (edit, remix, live, remaster) и регион проверяются человеком; `available` в очереди — не гарантия.
- Приложение не загружает и не меняет данные сторонних баз; слияние с рабочей базой AntiCensor выполняется отдельно.
- Диагностические сигналы и `automated_score` — подсказки. Подтверждение появляется только после действия пользователя.

## Версия

`v1.2.0` — контракт обмена v1 с AntiCensor, решения по выбранному Spotify ID, JSONL-экспорт/импорт решений, диагностические карточки, плеер замен и обновлённая документация.

Подробности изменений — в [`CHANGELOG.md`](CHANGELOG.md), рабочий контекст — в [`docs/track-review-context.md`](docs/track-review-context.md), план интеграции — в [`docs/integration-plan-v1.md`](docs/integration-plan-v1.md).

## Авторство и связь

Владелец и автор проекта — **Kochan29k** ([Telegram](https://t.me/Kochan29k)): идея, требования, приёмка, публикация.

Связь: [@Kochan29k](https://t.me/Kochan29k), баги и предложения — в [issues](https://github.com/Kochan29k/spotify-track-review/issues). Обсуждение AntiCensor — в [его репозитории](https://github.com/Kochan29k/spotify-anticensor-addons/issues).

## Поддержать проект

С вашей поддержкой у меня больше времени на новые идеи и улучшения: **[Поддержать](https://web.tribute.tg/d/WxQ)**.

## Благодарности

- [AntiCensor Add-ons](https://github.com/Kochan29k/spotify-anticensor-addons) — контракт обмена, очередь кандидатов и приём решений;
- [fcensor-data](https://github.com/fcensor-data) и [Hazzz895](https://github.com/Hazzz895) — публичные базы аудиозамен, которые использует плеер и чеккер;
- [EeveeAntiCensor](https://github.com/Roylax1337/EeveeAntiCensor) — отдельная iOS-реализация, использующая общий каталог замен;
- разработка, проверки и тексты — при участии OpenCode.
