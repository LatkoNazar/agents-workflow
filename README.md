# `agents-workflow` 🤖⚡

> **Універсальна інженерна система скілів, Git Worktree та Docker-сандбоксів для AI кодинг-агентів.**  
> Працює одночасно в **Claude Code, OpenAI Codex, Gemini CLI / Antigravity, Cursor та Windsurf** через єдиний відкритий стандарт `.agents/` та `AGENTS.md`.

---

## ⚡ Швидкий старт: Встановлення за 10 секунд

### Варіант А: Встановити глобально (доступно у всіх твоїх проектах) — *Рекомендовано*
```bash
npx skills add https://github.com/LatkoNazar/agents-workflow -g
```

### Варіант Б: Встановити тільки в поточний проект
```bash
npx skills add https://github.com/LatkoNazar/agents-workflow
```

---

## 🚀 Як цим користуватися (Покроковий гайд)

### Крок 1. Перша ініціалізація в репозиторії (`/init-agents`)
Відкрий чат будь-якого агента (**Claude Code, Codex CLI, Cursor, Antigravity**) у своєму проекті та напиши:
```text
/init-agents
```
**Що зробить агент:**
1. Тихо просканує твій стек (бекенд, фронтенд, базу даних, docker-compose).
2. Задасть 4 короткі питання по `grill-me` (з уже готовими рекомендованими відповідями `➡️ Recommended`).
3. Згенерує структуру `.agents/` зі скриптами автоматичного клонування dev-БД у Git worktree, налаштує субагентів та підключить захисні хуки для всіх AI-інструментів.

---

### Крок 2. Щоденний цикл розробки фічі (від ідеї до зеленого коду)

Коли береш нову фічу або баг, викликай скіли по черзі:

```mermaid
flowchart LR
    A["💡 Ідея фічі"] --> B["💬 /grill-me<br/>(Узгодження деталей)"]
    B --> C["📝 /to-spec<br/>(Специфікація PRD)"]
    C --> D["🎯 /to-tickets<br/>(Vertical Tracer Bullets)"]
    D --> E["🚀 /implement<br/>(Worktree + Docker Sandbox)"]
    E --> F["✅ Зелений мердж"]
```

1. **💬 Узгодження деталей та архітектури (без галюцинацій):**
   ```text
   /grill-me I want to add Stripe subscription billing
   ```
   *Агент проводить безжальне інтерв'ю раундами по 1–2 питання з варіантами рішень, доки всі крайові випадки та архітектура не узгоджені.*

2. **📝 Генерація специфікації (PRD):**
   ```text
   /to-spec
   ```
   *Створює структурований PRD: User Stories, публічні фасади Deep Modules, контракти API, межі тестування та Out of Scope.*

3. **🎯 Нарізка на вертикальні тікети (Tracer Bullets):**
   ```text
   /to-tickets
   ```
   *Ділить задачу на наскрізні вертикальні зрізи (`DB -> Facade -> Contract -> UI -> Integration Test`) із графом залежностей (`blocked_by`). Забороняє робити задачу горизонтальними шарами.*

4. **🚀 Реалізація в ізольованому сандбоксі:**
   ```text
   /implement 001-stripe-webhook
   # або для виконання всіх незаблокованих тікетів:
   /implement --all
   ```
   *Агент автоматично піднімає чистий Git worktree + клон твоєї dev-бази даних, пише код за суворим TDD, проходить рев'ю в чистому вікні, перевіряє `verify.sh` і зливає гілку.*

---

### 🔄 Як оновлювати систему в проектах

Коли в репозиторії `agents-workflow` виходять оновлення (нові скіли, покращені хуки чи нові субагенти):

* **Прямо в чаті агента:**
  ```text
  /update-agents
  ```
* **Або в терміналі:**
  ```bash
  ./.agents/scripts/update-agents.sh
  ```
*Скрипт безпечно оновить скіли, додасть нових субагентів та оновить захисні хуки, **ніколи не затираючи** твій `.agents/workflow.json` чи специфікації проекту.*

---

## 📚 Повний каталог скілів (20 скілів)

При вводі `/` у будь-якому агенті відображаються чіткі англомовні підписи дії та підказки аргументів:

### Ядро розробки (`skills/basic/`)
| Сліш-команда | Підпис в автокомпліті | Призначення |
| :--- | :--- | :--- |
| **`/init-agents`** | `Scaffold .agents/ workflow: setup Docker sandboxes, worktrees, multi-agent hooks, sub-agents, and AGENTS.md` | Первинне сканування проекту, інтерв'ю та розгортання інфраструктури. |
| **`/grill-me [idea]`** | `Interview me on requirements & architecture before coding (1-2 questions per round with recommendations)` | Узгодження архітектури та крайових випадків без галюцинацій. |
| **`/to-spec [spec-name]`** | `Synthesize grill-me decisions into a structured PRD with Deep Module facades, contracts & test seams` | Зведення відповідей у повноцінний PRD специфікації. |
| **`/to-tickets [spec.md]`**| `Decompose PRD into Vertical-Slice (Tracer Bullet) tickets with blocked_by DAG dependencies` | Нарізка наскрізних вертикальних тікетів (`DB -> Facade -> UI -> Test`). |
| **`/implement <ticket-id>\|--all`**| `Implement ticket(s) in isolated Git worktree with Docker dev sandbox, TDD & code review` | Повний цикл реалізації в ізольованому worktree + сандбоксі. |
| **`/tdd`** | `Enforce strict Red-Green-Refactor TDD on Deep Module facades against real cloned sandbox DB` | Суворий цикл TDD на фасадах проти реальної клонованої БД. |
| **`/ddd [claim/diff]`** | `Doubt-Driven Development: fresh-context adversarial review to find concurrency & edge bugs` | Презумпція сумніву в чистому контексті для пошуку прихованих багів. |
| **`/code-review [base-ref]`** | `Two-axis clean-context code review: spec completeness + deep module architecture standards` | Незалежне рев'ю двома паралельними агентами. |
| **`/antislop`** | `Anti-Slop Delivery Gate: blocks AI visual cliches, dead buttons, buzzwords & messy code` | Фільтр проти ШІ-шаблонів, пустих кнопок та сміттєвого коду. |
| **`/ui-from-reference <reference.png>`** | `Build UI 1:1 from screenshot using 0..100% coordinate grid & parallel cluster sub-agents` | Перенесення UI піксель-в-піксель за сіткою `0..100%` та кластерами. |
| **`/handoff [next-focus]`** | `Save clean session state to a handoff file so you can /clear and keep <100k Smart Zone` | Збереження вижимки перед очищенням контексту (принцип Мементо). |
| **`/find-skills <stack-or-topic>`** | `Search & install official skills for your stack (React, Next.js, FastAPI, etc.)` | Пошук зовнішніх скілів з екосистеми skills.sh під ваш стек. |
| **`/update-agents [--global]`** | `Update installed skills, agent hooks, and scripts to the latest version from git` | Безпечне оновлення скілів, скриптів, нових субагентів та хуків. |
| **`/codebase-design`** | `Deep Module architecture rules: narrow public facades, hidden internals, seams & locality` | Архітектурний гайд по Deep Modules та Seams. |
| **`/improve-architecture [module]`** | `Audit codebase architecture: detect shallow horizontal layers and refactor into deep modules` | Аудит та рефакторинг роздутих шарів у глибокі модулі. |

### Спеціалізовані розширення (`skills/addons/`)
| Сліш-команда | Підпис в автокомпліті | Призначення |
| :--- | :--- | :--- |
| **`/sync-contracts`** | `Sync backend & frontend contracts: generate TypeScript client & mocks from OpenAPI/Proto` | Автоматична генерація TS-клієнта та моків з OpenAPI/Proto. |
| **`/diagnosing-bugs <bug-or-error>`** | `Reproduce and fix bugs with a failing test inside isolated worktree & cloned dev DB` | Відтворення бага падаючим тестом у worktree-сандбоксі. |
| **`/design-an-interface <module-name>`** | `Design It Twice: explore competing Deep Module facade interfaces before implementation` | Створення двох конкуруючих архітектур фасаду перед кодингом. |
| **`/security-audit [endpoint-or-pr]`** | `Security audit & trust boundary check: hunt for IDOR, auth bypass, race & injection bugs` | Пошук вразливостей на межах довіри (OWASP/Cloudflare). |
| **`/code-simplification [file-path]`** | `Simplify green code: flatten nesting, remove boilerplate & guard early without breaking tests` | Спрощення та вирівнювання коду після зелених тестів. |

---

## 👥 Спеціалізовані субагенти (`.agents/agents/`)

Усі субагенти запускаються в **ізольованих контекстних вікнах** для економії токенів і максимальної концентрації на своїй задачі:

1. **`explorer.md`** — блискавична розвідка структури (читає тільки інтерфейси/фасади, 0% тіл функцій).
2. **`implementer.md`** — TDD-будівник вертикальних зрізів у Git worktree з миттєвим `verify.sh --affected`.
3. **`tester.md`** — лог-щит (захищає чат від тисяч рядків сирих логів) та жива перевірка DOM/UI у Chrome DevTools MCP.
4. **`reviewer.md`** — безкомпромісний рев'юер у чистому вікні за принципом **Doubt-Driven (`/ddd`)** та правилами Deep Modules / Anti-Slop.
5. **`merger.md`** — інтегратор гілок: фінальний `verify.sh --full`, мердж у `main` та знесення Docker-сандбоксу.
6. **`security-auditor.md`** — аудит безпеки меж довіри (IDOR/BOLA, Auth bypass, HMAC-вебхуки, race conditions).
7. **`web-performance-auditor.md`** — аудит Core Web Vitals (LCP, INP, CLS), зняття DevTools MCP трейсів та пошук важких бандлів.

---

## 🛡️ Крос-агентні запобіжники та хуки

Система автоматично налаштовує нативні запобіжники для **Claude Code**, **OpenAI Codex CLI**, **Gemini CLI / Antigravity** та **Cursor** через скрипт `setup-hooks.sh`:

1. **Жорстке блокування (`deny`):**
   - `git push --force` / `-f` / `--force-with-lease`
   - `git reset --hard`
   - `git clean -f`
   - Випадковий коміт секретів: `git add .env*` (дозволено лише `.env.example`/`.template`)
   - `rm -rf` за межами поточної робочої директорії
2. **Контроль людини на звичайний пуш (`ask`):**
   - На будь-яку спробу `git push` агент обов'язково запитує підтвердження користувача, тому ви завжди особисто контролюєте, що і коли летить у віддалений репозиторій.
3. **Stop-гейт («Турнікет на виході»):**
   - Перед завершенням ходу агента хук автоматично запускає `./.agents/scripts/verify.sh --affected`. Якщо агент змінив код і зламав тести або тайпчек, хід блокується з виведенням помилки, спонукаючи агента негайно виправити регресію.
4. **Єдиний `AGENTS.md` замість роздутих файлів:**
   - Працює у всіх сучасних агентах і тримається **до 100 рядків** для збереження сесії в межах **Smart Zone (<100k токенів)**.

---

## 🌙 Нічна зміна: Автономний ранер у терміналі (AFK Loop)

Якщо ви хочете запустити реалізацію тікетів автономно без постійного сидіння в чаті:
```bash
# Реалізувати один конкретний тікет:
./.agents/scripts/afk-loop.sh 001-tracer-bullet

# Запустити автоматичне виконання всіх незаблокованих AFK-тікетів:
./.agents/scripts/afk-loop.sh --all
```
Ранер послідовно або паралельним графом підніматиме worktree, клонуватиме Docker dev-стан, ганятиме тести й рев'ю, та зливатиме гілки.

---

## 🏗️ Структура репозиторію цільового проекту

Після виконання `/init-agents` у вашому репозиторії створюється акуратна інфраструктура:
```text
.agents/
├── workflow.json              # Конфіг Kanban, Docker-клонування, моделей та лімітів
├── agents/                    # 7 спеціалізованих субагентів
│   ├── explorer.md
│   ├── implementer.md
│   ├── tester.md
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
│   ├── setup-hooks.sh         # Автоналаштування хуків для Claude, Codex, Gemini, Cursor
│   ├── update-agents.sh       # Безпечне оновлення скілів, скриптів та хуків з репозиторію
│   ├── hook-pre-bash.sh       # PreToolUse: блокування деструктивних дій та ask на git push
│   ├── hook-stop-verify.sh    # Stop-гейт: автоперевірка verify.sh --affected перед завершенням
│   └── afk-loop.sh            # Автономний термінальний ранер (single / sequential / parallel DAG)
├── specs/                     # PRD специфікації
└── tickets/                   # Нарізані вертикальні тікети з blocked_by
```

---

## Ліцензія

MIT © [Latko Nazar](https://github.com/LatkoNazar)
