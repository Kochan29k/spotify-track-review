# Как выпустить Spotify Track Review v1.2.1

[Руководство агента](maintainer.md) · [Пользователю](guide.md) · [Планы](../ROADMAP.md) · [Изменения](../CHANGELOG.md)

**Статус — локальный кандидат.** Это инструкция для будущего выпуска. Выполняй команды по разделам из корня SpotifyTrackReview в PowerShell. Сверяй вывод и код завершения каждой команды. При ошибке остановись до следующего действия. Разрешения владельца на состав пакета, отправку в GitHub и публикацию постов проверяются отдельно.

При уже подготовленном индексе проверь git diff --cached и git write-tree. Если дерево совпадает с проверенным, повторное добавление не требуется. Удаления старых иллюстраций должны входить в тот же коммит, что и новая галерея.

## 1. Установи исходную точку

Локально при передаче HEAD 6809301, последний локальный тег v1.2.0. Это не проверка состояния GitHub. Цель — [Kochan29k/spotify-track-review](https://github.com/Kochan29k/spotify-track-review), ветка main, тег **v1.2.1**, вложение **SpotifyTrackReview-1.2.1.zip**. Совместим с AntiCensor v1.3.3. У Review своя версия. Черновые номера v1.3.0 и v1.3.3 для Review не использовать.

~~~powershell
git status -sb
git remote get-url origin
git diff --cached --name-status
git fetch origin --tags
git rev-list --left-right --count origin/main...HEAD
git log --oneline v1.2.0..HEAD
git tag --list v1.2.1
git ls-remote --tags origin refs/tags/v1.2.1 'refs/tags/v1.2.1^{}'
~~~

Ожидается правильный origin, понятный состав локальных правок и отсутствие чужих staged-файлов. Первое число rev-list — коммиты только на сервере. Если оно больше нуля, сравнить изменения с владельцем и интегрировать отдельно. Существующий тег сравнить с нужным коммитом. При совпадении перейти к недостающей стадии, при расхождении выбрать новую версию. Не переименовывать опубликованные версии. Не применять reset --hard, clean, push --force или push --tags.

## 2. Подготовь содержимое

- Сверить README, CHANGELOG, заголовок и версию index.html, идентификатор клиента LRCLIB в app.js, guide, рабочий контекст и tools/spotify-api-checkup/README.md. Сохранить корректные упоминания версии AntiCensor. Подготовить [снимки интерфейса](screenshots.md).
- Сравнить scanner-engine.js и scanner-names.js с tools/scanner/engine.js и tools/scanner/review/names.js в соседней согласованной версии AC. При разнице проверить diff с учётом LF. Поставлять скрипты вместе, без сборщика.
- Проверить examples/demo-audit.json на синтетических данных. В Git уже есть исторические примеры data/spotify-review-*. Не заменять их личными выгрузками. В пользовательский ZIP они не нужны. Список Git и содержимое ZIP проверять отдельно.
- Не переносить очередь SQLite, решения и ключи браузера в новый релиз. Проверить переход со старой версии на копии профиля, экспортировать решения и исходную очередь до перехода между file:// и помощником.

~~~powershell
node --check app.js
node --check author.js
node --check collection-ui.js
Get-FileHash scanner-engine.js,scanner-names.js,../MyAntiCensor/tools/scanner/engine.js,../MyAntiCensor/tools/scanner/review/names.js
node --test tests/*.test.cjs
git diff --check
git ls-files --others --exclude-standard
~~~

При передаче было 9 успешных тестов. Проверь также локальный HTML и серверный режим на ширинах карточки 320, 560 и 1080 px. Конкретные сценарии приведены в руководстве агента.

## 3. Собери индекс по именам

Это пример для текущего состава. Перед выполнением вычеркни неподготовленное, проверь каждый новый файл. Не добавляй рабочую папку целиком. Новые картинки добавляй отдельным git add по точному пути после просмотра. Не используй -f для черновиков.

~~~powershell
git add -- screenshots/README.md screenshots/track-review-1.2.1-overview.png screenshots/track-review-1.2.1-catalog.png screenshots/track-review-1.2.1-decisions.png
git add -- .gitignore AGENTS.md README.md CHANGELOG.md ROADMAP.md
git add -- docs/guide.md docs/maintainer.md docs/release-plan.md docs/screenshots.md
git add -- app.js index.html styles.css author.js collection.js collection-ui.js
git add -- scanner-bridge.js scanner-engine.js scanner-names.js
git add -- tools/spotify-api-checkup/README.md docs/track-review-context.md examples/demo-audit.json
git add -- 'tests/*.test.cjs'
git diff --cached --check
git diff --cached --stat
git diff --cached --name-status
git diff --cached
git ls-files | Select-String '(^|/)(results|backups?|publication)/|\.env|\.sqlite|\.pin$|\.zip$|review-real-|work-plan|SESSION_CONTEXT|opencode.json'
~~~

Проверить все совпадения, включая уже отслеживаемые файлы. Исключить ключи, токены, частные отчёты и локальные пути. Для случайно подготовленного собственного файла использовать git restore --staged -- с его точным именем. Изменения на диске сохранятся. Не включать opencode.json, снимки review-real-*, локальные изображения ручной проверки или сохранённые отчёты checker.


## 4. Проверь коммит и ZIP до отправки

После согласования состава создай коммит. Сохрани ZIP в новом временном каталоге, вне исходников. В команды упаковки включены только пути из коммита. Убедись, что ранее отслеживаемые изображения, примеры и инструкции можно показывать публике.

~~~powershell
git commit -m "Release Spotify Track Review 1.2.1"
git show -1 --stat
$rev = git rev-parse HEAD
$out = Join-Path $env:TEMP ('SpotifyTrackReview-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $out
$zip = Join-Path $out 'SpotifyTrackReview-1.2.1.zip'
git archive --format=zip --prefix=SpotifyTrackReview/ -o $zip $rev -- README.md CHANGELOG.md ROADMAP.md LICENSE index.html app.js author.js styles.css collection.js collection-ui.js scanner-bridge.js scanner-engine.js scanner-names.js spotify-track-review.ico docs examples screenshots tools tests
Expand-Archive -LiteralPath $zip -DestinationPath $out
Get-FileHash -LiteralPath $zip -Algorithm SHA256
Push-Location (Join-Path $out 'SpotifyTrackReview')
try { node --test tests/*.test.cjs } finally { Pop-Location }
~~~

Просмотри архив, проверь загрузку JS, стили, документацию и лицензию. Папки MyAntiCensor и SpotifyTrackReview должны оказаться рядом при распаковке обоих пользовательских ZIP. Автоматические Source code архивы GitHub имеют другие имена папок. При изменении SHA коммита пересобери и повтори проверку.

## 5. Push и тег только по разрешению

Сначала убедись, что HEAD — проверенный коммит, удалённая main не изменилась и тег свободен. Для прямой отправки в разрешённую main:

~~~powershell
git tag -a v1.2.1 -m "Spotify Track Review 1.2.1" $rev
git rev-parse HEAD 'v1.2.1^{}'
git push --dry-run --atomic origin HEAD:refs/heads/main refs/tags/v1.2.1
git push --atomic origin HEAD:refs/heads/main refs/tags/v1.2.1
git ls-remote origin refs/heads/main refs/tags/v1.2.1 'refs/tags/v1.2.1^{}'
~~~

Если main защищена, вместо прямого маршрута до создания тега отправь разрешённую ветку через `git push -u origin HEAD:refs/heads/release/1.2.1`, открой PR, дождись проверок и слияния. Получи новую origin/main, повтори тесты и упаковку на фактическом коммите слияния. Создай аннотированный тег на этом SHA и отправь только `git push origin refs/tags/v1.2.1`. Сравни разыменованный тег с проверенным SHA. При частичном сбое проверь сервер, не выполняй команды вслепую второй раз.

## 6. GitHub Release и контроль

1. Подготовь оба черновика. Для совместного объявления сначала выпусти проверенную версию Review, затем AC. Не ставь общему комплекту один номер. Дождись готовности обеих ссылок перед анонсом.
2. Открой [создание релиза](https://github.com/Kochan29k/spotify-track-review/releases/new), выбери уже существующий v1.2.1, заголовок «Spotify Track Review 1.2.1». Вставь текст из локального редакционного пакета или собери его из CHANGELOG. Приложи SpotifyTrackReview-1.2.1.zip, укажи фактический SHA-256. Проверь, что распакованный index.html открывается без установленного помощника.
3. Сначала сохрани черновик. После разрешения выпусти стабильный релиз, убери prerelease и проверь статус Latest. Открой [ссылку версии](https://github.com/Kochan29k/spotify-track-review/releases/tag/v1.2.1) и [latest](https://github.com/Kochan29k/spotify-track-review/releases/latest) без авторизации. Скачай вложение, сравни SHA и проверь запуск. Проверь одноразовое сопряжение на тестовом профиле с актуальным AC.
4. Запиши commit, tag, URL, SHA вложения, число тестов, результат ручной приёмки и оставшиеся проблемы. Только после этого переходи к постам.

## Если что-то пошло не так

До push исправить рабочую копию, повторно проверить состав и тесты. После push не перемещать опубликованный тег. При дефекте уведомить владельца, остановить анонсы, подготовить исправление отдельным коммитом и новой версией. Если нужно вернуть main, согласовать git revert конкретного коммита. Для локального отката сначала сохранить очередь и решения. Открыть предыдущую копию в отдельной папке. Не очищать localStorage, IndexedDB или SQLite.
