# agents-workflow · Git worktrees and Docker sandboxes for AI coding agents

[Setup guide for parallel coding agents · Інструкція](https://latkonazar.github.io/agents-workflow/)

Run coding agents in parallel on separate tasks in the same repository. Each task gets its own Git worktree and Docker sandbox. The installer adds skills for planning, test-driven development and code review to **Claude Code, OpenAI Codex, Gemini CLI, Cursor and Devin CLI**.

Запускай кілька ШІ-агентів паралельно в одному репозиторії. Кожна задача отримує окремий Git worktree та ізольоване середовище Docker. Вибери один або кілька клієнтів, щоб встановити скіли для планування, розробки через тести й перевірки коду.

---

## Встановлення в проєкті

З кореня цільового Git-репозиторію отримай свіжу копію системи та вибери клієнтів. Якщо в проєкті вже є `.agents/`, спершу переглянь інструкцію з переходу нижче. Потрібні Bash, Git і Python 3.9+.

```bash
git clone --depth 1 https://github.com/LatkoNazar/agents-workflow.git ../agents-workflow
bash ../agents-workflow/skills/basic/aw-update-agents/scripts/update-agents.sh --source ../agents-workflow --only codex,gemini
```

Для одного клієнта вкажи `--only gemini` або `--only codex` (також `gpt`). Доступні також `claude`, `cursor`, `devin` і `--all`. Файл `.agents/installation.json` зберігає вибір, версію джерела та контрольні суми файлів. Після встановлення в новому проєкті запусти `/aw-init-agents`, щоб налаштувати перевірки й робоче середовище під свій стек.

### Перехід зі старої версії

Якщо в проєкті ще немає `.agents/installation.json`, використовуй скрипт зі свіжої копії системи. Старий локальний скрипт може налаштувати всі клієнти. Підготуй копію командою `git clone` вище або онови наявну через `git -C ../agents-workflow pull --ff-only`.

З кореня цільового проєкту переглянь план. Заміни `codex,gemini` на свій список клієнтів в обох командах.

```bash
bash ../agents-workflow/skills/basic/aw-update-agents/scripts/update-agents.sh --source ../agents-workflow --only codex,gemini --dry-run
```

Перевір `Skipped` і `Preserved`. Якщо план підходить, застосуй його.

```bash
bash ../agents-workflow/skills/basic/aw-update-agents/scripts/update-agents.sh --source ../agents-workflow --only codex,gemini
```

Якщо в `Skipped` є сам `update-agents.sh` або `installation.py`, продовжуй запускати скрипт зі свіжої копії, доки не узгодиш локальні зміни. Перевір провайдерів ролей у `.agents/workflow.json` через `--doctor`. Інсталятор зберігає наявні налаштування проєкту.

## 🚀 Як цим користуватися (Покроковий гайд)

### Крок 1. Перша ініціалізація в репозиторії (`/aw-init-agents`)
Відкрий чат вибраного клієнта у своєму проєкті та напиши:
```text
/aw-init-agents
```
**Що зробить агент:**
1. Тихо просканує твій стек (бекенд, фронтенд, базу даних, docker-compose).
2. Задасть 4 короткі питання по `aw-grill-me` (з уже готовими рекомендованими відповідями `➡️ Recommended`).
3. Згенерує структуру `.agents/` зі скриптами автоматичного клонування dev-БД у Git worktree, внутрішніми правилами `.agents/rules/`, субагентами та захисними хуками для вибраних клієнтів.

---

### Крок 2. Щоденний цикл розробки фічі (від ідеї до зеленого коду)

Після `/aw-init-agents` можна писати звичайною мовою. Проєктний `AGENTS.md` спрямовує запит до `orchestrate-work`, а той вибирає процедуру. «Як це працює?» запускає дослідження за потреби. «Хочу нову фічу, допоможи продумати» веде до `aw-grill-me`, якщо лишилися важливі рішення. «Реалізуй тікет 001» запускає цикл `aw-implement`. Ручні сліш-команди доступні для явного вибору етапу.

В інтерактивному циклі оркестратор просить підтвердити результат Grill Me, PRD, план тікетів і перевірену реалізацію. На кожному етапі можна погодити наступний крок, попросити правки або повернутися до попереднього рішення. Після Grill Me можна запросити ще один раунд запитань. Оркестратор чекає відповіді й продовжує в цьому ж чаті.

Точка входу в цикл реалізації в чаті — `/aw-implement <ticket-id>`. У терміналі — `./.agents/scripts/afk-loop.sh <ticket-id>`. Передай `--all`, коли хочеш запустити чергу. Для оновленого проєкту додай правила маршрутизації з шаблону до наявного `AGENTS.md`.

`/lint-comments setup` налаштовує перевірку під мови проєкту. Після налаштування `verify.sh --affected` перевіряє додані й змінені коментарі, а `verify.sh --full` запускає всі підключені мовні перевірки з урахуванням погодженого стану легасі. У проєкті з власним `verify.sh` скіл також додає виклик адаптера до чинного контуру перевірки.

```mermaid
flowchart LR
    A["💡 Ідея фічі"] --> B["💬 /aw-grill-me<br/>(Узгодження деталей)"]
    B -->|Рішення погоджено| C["📝 /aw-to-spec<br/>(Специфікація PRD)"]
    C -->|PRD погоджено| D["🎯 /aw-to-tickets<br/>(Vertical Tracer Bullets)"]
    D -->|Тікети погоджено й вибрано задачу| E["🚀 /aw-implement<br/>(Worktree + Docker Sandbox)"]
    E -->|Результат погоджено| F["PR або merge"]
```

1. **💬 Узгодження деталей та архітектури (без галюцинацій):**
   ```text
   /aw-grill-me I want to add Stripe subscription billing
   ```
   *Агент проводить безжальне інтерв'ю раундами по 1–2 питання з варіантами рішень, доки всі крайові випадки та архітектура не узгоджені.*

2. **📝 Генерація специфікації (PRD):**
   ```text
   /aw-to-spec
   ```
   *Створює структурований PRD: User Stories, публічні фасади Deep Modules, контракти API, межі тестування та Out of Scope.*

3. **🎯 Нарізка на вертикальні тікети (Tracer Bullets):**
   ```text
   /aw-to-tickets
   ```
   *Ділить задачу на наскрізні вертикальні зрізи (`DB -> Facade -> Contract -> UI -> Integration Test`) із графом залежностей (`blocked_by`). Забороняє робити задачу горизонтальними шарами.*

4. **🚀 Реалізація в ізольованому сандбоксі:**
   ```text
   /aw-implement 001-stripe-webhook
   # або для виконання всіх незаблокованих тікетів:
   /aw-implement --all
   ```
   *Оркестратор запускає воркерів у Git worktree з клонованою dev-базою. Вони реалізують зміни за TDD, запускають `verify.sh` і проводять незалежне рев’ю. Оркестратор показує докази й питає, чи переходити до PR або merge.*

---

### 🔄 Як оновлювати систему в проектах

У чаті запусти `/aw-update-agents` або використай скрипт з кореня проєкту.

| Команда | Результат |
| --- | --- |
| `./.agents/scripts/update-agents.sh --dry-run` | План оновлення без запису змін |
| `./.agents/scripts/update-agents.sh` | Оновлення для збережених клієнтів і звіт про зміни файлів |
| `./.agents/scripts/update-agents.sh --source ../agents-workflow` | Оновлення з локальної копії замість віддаленої гілки main |
| `./.agents/scripts/update-agents.sh --doctor` | Перевірка встановлення й доступності інструментів |
| `./.agents/scripts/update-agents.sh --rollback` | Відкат останнього оновлення з локальної резервної копії Git |

Щоб змінити вибір для наступних оновлень, виконай `./.agents/scripts/update-agents.sh --only gemini` або вкажи кілька клієнтів через кому. Каталоги невибраних клієнтів залишаться на диску. Відкат охоплює останню операцію зі змінами. Якщо після неї ти відредагував файли, які треба відновити, скрипт зупинить відкат.

Скорочений звіт тестового оновлення для Codex

```text
Clients: codex
Updated skills: aw-init-agents
Updated agents: flow-breaker
Added: 0
Updated: 3
  .agents/skills/aw-init-agents/templates/agents/flow-breaker.md
  .agents/agents/flow-breaker.md
  .agents/installation.json
Preserved: 5
Skipped: 0
Unchanged: 93
```

У цьому прикладі змінилися шаблон, робочий файл агента та опис інсталяції. `Preserved` показує файли, якими керує проєкт. `Skipped` перелічує пропущені файли й причини. Порівняй їх із шаблонами та перенеси потрібні зміни вручну. Для нових навичок і ролей з'являться рядки `Added skills` та `Added agents`.

---

## 📚 Каталог скілів (`skills/`) та правил (`rules/`)

Використовуй команди `/aw-*` у клієнтах, які підтримують їх виклик через `/`. Усі технічні стандарти коду та перевірки винесені у внутрішні правила (`rules/`) і діють під капотом, не засмічуючи меню автокомпліту.

### 🟢 Інтерактивні сліш-команди для розробника (`skills/`)
| Сліш-команда | Підпис в автокомпліті | Призначення |
| :--- | :--- | :--- |
| **`/aw-init-agents`** | `Scaffold .agents/ workflow: setup Docker sandboxes, worktrees, multi-agent hooks, sub-agents, and AGENTS.md` | Первинне сканування проекту, опитування `aw-grill-me` та генерація всієї агентської інфраструктури. |
| **`/aw-grill-me [idea]`** | `Interview me on requirements & architecture before coding (1-2 questions per round with recommendations)` | Узгодження архітектури та крайових випадків без галюцинацій. |
| **`/aw-to-spec [spec-name]`** | `Synthesize grill-me decisions into a structured PRD with Deep Module facades, contracts & test seams` | Зведення відповідей у повноцінний PRD специфікації. |
| **`/aw-to-tickets [spec.md]`**| `Decompose PRD into Vertical-Slice (Tracer Bullet) tickets with blocked_by DAG dependencies` | Нарізка наскрізних вертикальних тікетів (`DB -> Facade -> UI -> Test`). |
| **`/aw-implement <ticket-id>\|--all`**| `Implement ticket(s) in isolated Git worktree with Docker dev sandbox, TDD & code review` | Повний цикл реалізації в ізольованому worktree + сандбоксі. |
| **`/aw-dashboard [--port 4321]`** | `Launch read-only live web UI to visualize ticket DAG, complexity metrics, active worktrees & Smart Zone telemetry` | Локальний read-only веб-дашборд графа тікетів, критичного шляху, перемикача гілок/worktree та телеметрії виконання. |
| **`/aw-update-agents [--dry-run]`** | `Update installed skills, agent hooks, rules, and scripts to the latest version from git` | Безпечне оновлення скілів, правил, скриптів, нових субагентів та хуків. |
| **`/aw-doctor`** | Check project installation | Діагностика файлів, конфігурації та клієнтів. |
| **`/aw-antislop`** | `Anti-Slop Delivery Gate: blocks AI visual cliches, dead buttons, buzzwords & messy code` | Фільтр проти ШІ-шаблонів, пустих кнопок та сміттєвого коду. |
| **`/aw-ui-from-reference <reference.png>`** | `Build UI 1:1 from screenshot using 0..100% coordinate grid & parallel cluster sub-agents` | Перенесення UI піксель-в-піксель за сіткою `0..100%` та кластерами. |
| **`/aw-design-an-interface <module-name>`** | `Design It Twice: explore competing Deep Module facade interfaces before implementation` | Створення двох конкуруючих архітектур фасаду перед кодингом. |
| **`/aw-security-audit [endpoint-or-pr]`** | `Security audit & trust boundary check: hunt for IDOR, auth bypass, race & injection bugs` | Пошук вразливостей на межах довіри (OWASP/Cloudflare). |
| **`/aw-diagnosing-bugs <bug-or-error>`** | `Reproduce and fix bugs with a failing test inside isolated worktree & cloned dev DB` | Відтворення бага падаючим тестом у worktree-сандбоксі. |
| **`/aw-improve-architecture [module]`** | `Audit codebase architecture: detect shallow horizontal layers and refactor into deep modules` | Аудит та рефакторинг роздутих шарів у глибокі модулі. |
| **`/aw-handoff [next-focus]`** | `Save clean session state to a handoff file so you can /clear and keep <100k Smart Zone` | Збереження вижимки перед очищенням контексту (принцип Мементо). |
| **`/aw-find-skills <stack-or-topic>`** | `Search & install official skills for your stack (React, Next.js, FastAPI, etc.)` | Пошук зовнішніх скілів з екосистеми skills.sh під ваш стек. |
| **`/orchestrate-work`** | `Route plain-language project questions, feature ideas, and ticket execution to the appropriate agent workflow` | Маршрутизація звичайної мови у чаті до відповідної процедури. |
| **`/lint-comments`** | `Configure and run parser-backed checks that block prose comments in code` | Підключає мовні перевірки коментарів до `verify.sh` через проєктний адаптер. |

### ⚙️ Внутрішні правила агентів (`rules/` — діють автоматично під капотом)
Ці стандарти копіюються в `.agents/rules/` і вшиті в системні промпти відповідних ролей у `.agents/agents/`:
| Правило | Роль, яка застосовує | Що робить |
| :--- | :--- | :--- |
| **`codebase-design.md`** | `implementer`, `reviewer` | Архітектурний стандарт Deep Modules: вузькі публічні фасади (`facade.*`, `index.*`), приховані нутрощі (`internal/`), висока локальність. |
| **`tdd.md`** | `implementer` | Суворий цикл Red-Green-Refactor проти реальної БД у сандбоксі перед написанням коду. |
| **`ddd.md`** | `reviewer`, `tester` | Doubt-Driven Development: презумпція сумніву, пошук race conditions, дедлоків та крайових випадків у чистому контексті. |
| **`code-review.md`** | `reviewer` | Двохосьове рев'ю: повнота вертикального зрізу за ТЗ + архітектурні межі модулів. |
| **`sync-contracts.md`** | `implementer`, `merger` | Автоматичний контрактний синк між бекендом (OpenAPI) та фронтендом (TypeScript) при кожній зміні DTO/API. |
| **`code-simplification.md`** | `reviewer`, `implementer` | Спрощення та вирівнювання коду: видалення зайвих шарів абстракції та бойлерплейту після проходження тестів. |

---

## 👥 Спеціалізовані субагенти (`.agents/agents/`)

Усі субагенти запускаються в **ізольованих контекстних вікнах** для економії токенів і максимальної концентрації на своїй задачі:

1. **`explorer.md`** — блискавична розвідка структури (читає тільки інтерфейси/фасади, 0% тіл функцій).
2. **`implementer.md`** — TDD-будівник вертикальних зрізів у Git worktree з миттєвим `verify.sh --affected`.
3. **`tester.md`** — лог-щит (захищає чат від тисяч рядків сирих логів) та жива перевірка DOM/UI у Chrome DevTools MCP.
4. **`ui-polisher.md`** — спеціаліст з візуальної естетики UI: нарізає скріншоти 3 в'юпортів через `ui-ref.py` на регіони та інспектує кожен кроп на симетрію, відсутність сирітських переносів, Progressive Compaction і анти-слоп.
5. **`reviewer.md`** — безкомпромісний рев'юер у чистому вікні за принципом **Doubt-Driven (`.agents/rules/ddd.md`)** та правилами Deep Modules / Anti-Slop.
6. **`merger.md`** — інтегратор гілок: фінальний `verify.sh --full`, мердж у `main` та знесення Docker-сандбоксу.
7. **`security-auditor.md`** — аудит безпеки меж довіри (IDOR/BOLA, Auth bypass, HMAC-вебхуки, race conditions).
8. **`web-performance-auditor.md`** — аудит Core Web Vitals (LCP, INP, CLS), зняття DevTools MCP трейсів та пошук важких бандлів.
9. **`input-breaker.md`** перевіряє порожні поля, незвичні символи та граничні значення. Наприклад, чи зберігається останній символ після повторного відкриття форми.
10. **`flow-breaker.md`** повторює й перериває дії. Наприклад, чи не створює подвійне натискання «Зберегти» два записи.

11. **`concurrency-breaker.md`** перевіряє паралельні записи й конфлікти версій, коли змінилися транзакції чи механізми синхронізації.
12. **`recovery-breaker.md`** симулює тимчасову недоступність залежності після змін клієнтів API, тайм-аутів або повторних спроб.
13. **`migration-breaker.md`** після змін міграцій перевіряє, чи можна прочитати старі дані після оновлення тестової бази.
14. **`environment-breaker.md`** перевіряє запуск зі зміненими параметрами середовища після правок конфігурації.

Перші два брейкери працюють на кожній перевірці. Для решти чотирьох `.agents/scripts/select-breakers.sh <base-sha> <candidate-sha>` шукає ознаки у шляхах і змінених рядках. Це евристика. Перевір список вручну, якщо проєкт має нестандартну структуру. Одночасно на один тикет працює щонайбільше `orchestration.maxParallelEvaluators` оцінювачів (типово 2).

Кожен брейкер працює з власними тестовими даними до 5 хвилин або 10 сценаріїв. Збій блокує злиття. Агент повертає кроки відтворення, очікуваний і фактичний результати та шлях до доказів. Якщо середовище недоступне, агент окремо вказує причину.

Щоб додати агентів до наявного проєкту, запусти `/aw-update-agents` з оновленої версії. За замовчуванням брейкери успадковують провайдера й модель `tester`. Щоб вимкнути окрему перевірку, установи `orchestration.roles.inputBreaker.enabled` або `orchestration.roles.flowBreaker.enabled` у `false` у файлі `.agents/workflow.json`.

---

## 🛡️ Крос-агентні запобіжники та хуки

Система налаштовує нативні запобіжники для вибраних клієнтів серед **Claude Code** (`.claude/settings.json`), **OpenAI Codex CLI** (`.codex/hooks.json`), **Gemini CLI** (`.gemini/settings.json`) та **Cursor** (`.cursor/hooks.json`) і **Devin** (`.devin/hooks.v1.json`) через скрипт `setup-hooks.sh`:

1. **Жорстке блокування (`deny`):**
   - `git push --force` / `-f` / `--force-with-lease`
   - `git reset --hard`
   - `git clean -f`
   - Випадковий коміт секретів: `git add .env*` (дозволено лише `.env.example`/`.template`)
   - `rm -rf` за межами поточної робочої директорії
   - Сирий `git worktree add` (якщо існує `./.agents/scripts/worktree-up.sh` — змушує використовувати `worktree-up.sh <ticket-id>`)
2. **Контроль людини на звичайний пуш (`ask`):**
   - На будь-яку спробу `git push` агент обов'язково запитує підтвердження користувача, тому ви завжди особисто контролюєте, що і коли летить у віддалений репозиторій.
3. **Маршрутизація на старті ходу (`UserPromptSubmit` / `BeforeAgent` — `hook-prompt-route.sh`):**
   - Якщо в проєкті є `.agents/workflow.json`, додає коротке нагадування на кожному запиті починати через `orchestrate-work`, дотримуватися Ticket-First Gate, використовувати `worktree-up.sh`, передавати воркерам `.agents/agents/<role>.md` + `.agents/rules/*.md` та логувати хендофи через `runtime-state.sh`.
4. **Ticket-First Gate (`hook-pre-edit.sh`):**
   - Блокує редагування вихідного коду (`deny`), доки в `.agents/tickets/` немає хоча б одного активного тікета зі `status: in-progress` (при цьому редагування `.agents/*`, документації та конфігів агентів завжди дозволено).
5. **Stop-гейт («Турнікет на виході»):**
   - Перед завершенням ходу агента хук автоматично запускає `./.agents/scripts/verify.sh --affected`. Якщо агент змінив код і зламав тести або тайпчек, хід блокується з виведенням помилки, спонукаючи агента негайно виправити регресію.
6. **Єдиний `AGENTS.md` замість роздутих файлів:**
   - Працює у всіх сучасних агентах і тримається **до 100 рядків** для збереження сесії в межах **Smart Zone (<100k токенів)**.

---

## 🌙 Нічна зміна: Автономний ранер у терміналі (AFK Loop) та Live Dashboard

Якщо ви хочете запустити реалізацію тікетів автономно без постійного сидіння в чаті:
```bash
# Реалізувати один конкретний тікет:
./.agents/scripts/afk-loop.sh 001-tracer-bullet

# Запустити автоматичне виконання всіх незаблокованих AFK-тікетів:
./.agents/scripts/afk-loop.sh --all

# Відкрити живий read-only веб-дашборд графа тікетів, складності та Smart Zone (http://127.0.0.1:4321):
node ./.agents/scripts/dashboard.mjs
```
Ранер послідовно або паралельним графом підніматиме worktree, клонуватиме Docker dev-стан, ганятиме тести й рев'ю, зливатиме гілки, записуватиме живу телеметрію в `.agents/runtime/<ticket-id>.json` та локальні докази виконання в `.agents/evidence/<ticket-id>/proof.json` для `/aw-dashboard`.

Для `orchestration.mergeStrategy: "pr"` потрібен автентифікований `gh`. Ранер перевіряє цільову гілку та SHA відкритого PR і залишає тикет на рев’ю. За прямого злиття ранер має підтвердити наявність перевіреного коміту в цільовій гілці та успішно виконати `verify.sh --full` перед завершенням тикета.

**Докази виконання (Evidence) та Git Trailers:**
- Субагенти `implementer` та `merger` додають у коміти структуровані Git-трейлери (`Ticket: <ticket-id>`, `Verified: <summary>`, `Reviewed: APPROVED`, `PR: <url>`), які `dashboard.mjs` автоматично підтягує у вкладку **Evidence** разом із diff-статистикою та зміненими файлами.
- Субагент `tester` зберігає скріншоти UI-перевірки (наприклад, `desktop.png`, `mobile.png`) у `.agents/evidence/<ticket-id>/`, а `afk-loop.sh` атомарно формує `proof.json` після мерджу. Директорії `.agents/runtime/` та `.agents/evidence/` додаються до `.gitignore`.

---

## 🏗️ Структура репозиторію цільового проекту

У самому `agents-workflow` скрипти зберігаються поруч зі своїми скілами (`skills/basic/<skill>/scripts/`, а крос-агентні хуки — у `skills/basic/aw-init-agents/templates/hooks/`). Під час виконання `/aw-init-agents` або `/aw-update-agents` вони синхронізуються в єдину папку `.agents/scripts/` цільового репозиторію:
```text
.agents/
├── installation.json          # Клієнти, ревізія та контрольні суми
├── workflow.json              # Конфіг Kanban, Docker-клонування, моделей та лімітів
├── rules/                     # Внутрішні інженерні стандарти (діють під капотом)
│   ├── codebase-design.md
│   ├── tdd.md
│   ├── ddd.md
│   ├── code-review.md
│   ├── sync-contracts.md
│   └── code-simplification.md
├── agents/                    # 14 спеціалізованих субагентів
│   ├── explorer.md
│   ├── implementer.md
│   ├── tester.md
│   ├── input-breaker.md
│   ├── flow-breaker.md
│   ├── concurrency-breaker.md
│   ├── recovery-breaker.md
│   ├── migration-breaker.md
│   ├── environment-breaker.md
│   ├── ui-polisher.md
│   ├── reviewer.md
│   ├── merger.md
│   ├── security-auditor.md
│   └── web-performance-auditor.md
├── scripts/                   # Виконувані скрипти сандбоксу та безпеки
│   ├── worktree-up.sh         # Git worktree + повний клон Postgres, Mongo, Redis, Volumes
│   ├── worktree-down.sh       # Знесення клонованого сандбоксу + видалення worktree
│   ├── verify.sh              # Єдиний контур: Boundary check -> Backend -> Contracts -> Frontend
│   ├── lint-ui.sh             # Опціональний UI-лінтер токенів та анти-слопу
│   ├── ui-ref.py              # Накладання координатної сітки 0..100% та кропінг кластерів
│   ├── setup-hooks.sh         # Автоналаштування хуків для вибраних клієнтів
│   ├── update-agents.sh       # Безпечне оновлення скілів, правил, скриптів та хуків
│   ├── hook-prompt-route.sh   # UserPromptSubmit/BeforeAgent: нагадування про orchestrate-work та правила
│   ├── hook-pre-bash.sh       # PreToolUse: блокування деструктивних дій, сирого git worktree add та ask на git push
│   ├── hook-pre-edit.sh       # PreToolUse: Ticket-First Gate (блокує правки коду без in-progress тікета)
│   ├── hook-stop-verify.sh    # Stop-гейт: автоперевірка verify.sh --affected перед завершенням
│   ├── runtime-state.sh       # Атомарний запис телеметрії виконання в .agents/runtime/
│   ├── afk-loop.sh            # Автономний термінальний ранер (single / sequential / parallel DAG)
│   └── dashboard.mjs          # Read-only веб-монітор DAG, перемикач гілок/worktree та Smart Zone
├── runtime/                   # Ефемерна телеметрія виконання для dashboard.mjs (у .gitignore)
├── evidence/                  # Локальні докази виконання (proof.json та скріншоти, у .gitignore)
├── specs/                     # PRD специфікації
└── tickets/                   # Нарізані вертикальні тікети з blocked_by
```

---

## Ліцензія

MIT © [Latko Nazar](https://github.com/LatkoNazar)
