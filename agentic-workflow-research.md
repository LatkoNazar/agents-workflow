# Агентна розробка з Pstack, Cursor Plugins і workflow Kun Chen

Розбір п’яти джерел станом на 19 листопада 2026 року. Для GitHub використано публічну документацію, маніфест і ключові файли Pstack. Для Lauren Tan — офіційну стенограму та слайди. Для Eric Tech — його карту, доступну індексовану розшифровку й розділи відео. Для Kun Chen — копію автоматичних субтитрів і репозиторії автора. GitHub-частина охоплює структуру каталогу й інвентар Pstack за документацією. Повне рекурсивне дерево репозиторію та відеопотоки напряму отримати не вдалося.

## 1. Cursor Plugins як система пакування

[Репозиторій Cursor Plugins](https://github.com/cursor/plugins) — публічний MIT-монорепозиторій. Каталог реєструється в [`.cursor-plugin/marketplace.json`](https://github.com/cursor/plugins/blob/main/.cursor-plugin/marketplace.json), а окремий пакет має `.cursor-plugin/plugin.json`. Компоненти залежно від пакета включають `skills/<name>/SKILL.md` з frontmatter, правила `.mdc`, файли агентів, MCP-конфігурацію й документацію. У корені також є `.claude-plugin/`, `harness/pstack/`, `schemas/`, `scripts/`, CI та `third_party/`. Повний перелік інтеграцій з описами та прямими шляхами опубліковано у звіреному каталозі. [README і каталог](https://github.com/cursor/plugins#plugins).

| Пакет або група | Що містить |
| --- | --- |
| `pstack`, `dyl-stack` | Інженерні процедури й принципи. Dyl Stack будує власний стиль поверх Pstack |
| `cursor-team-kit` | Повторно використовувані перевірки та інструменти для CI, рев’ю, PR, CLI і UI |
| `orchestrate`, `advisor` | Розподіл великих задач між планувальниками, виконавцями та верифікаторами. Окремо — порада моделі на важливих рішеннях |
| `thermos`, `pr-review-canvas` | Глибоке рев’ю гілки. Окремо — представлення PR за важливістю змін |
| `continual-learning`, `teaching` | Вивчення історії сесій для оновлення пам’яті проєкту, навчальні плани та ретроспективи |
| `agent-compatibility`, `cli-for-agent`, `create-plugin` | Перевірка придатності репозиторію для агентів, шаблони агентських CLI, створення та валідація плагінів |
| `ralph-loop`, `docs-canvas` | Ітераційні цикли та навігаційне представлення документації відповідно |
| `cursor-sdk`, `origin-apps`, `grok-voice` | SDK і автоматизації, інтеграції з Origin API, голосові сценарії |
| `third_party/` | Пакети для пошти, документів, календарів, CRM, аналітики, фінансових даних і розгортання |

Джерело переліку та призначень — [офіційний каталог Cursor](https://raw.githubusercontent.com/cursor/plugins/main/README.md).

## 2. Pstack Lauren Tan

Перевірений маніфест гілки `main` показував **0.15.44**, MIT, автора Lauren Tan і каталоги `skills/` та `agents/`. Основний інтерфейс — `/setup-pstack` для вибору моделей і бюджету міркування та `/poteto-mode` для роботи. Режим приймає ціль, підбирає playbook, заводить список кроків, підключає потрібні скіли й збирає докази. Головна сесія веде playbook, `poteto-agent` отримує делеговані частини, а `comment-sicko` аналізує коментарі через `/no-comments`. [Маніфест](https://github.com/cursor/plugins/blob/main/pstack/.cursor-plugin/plugin.json), [маршрутизатор](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/SKILL.md).

### Встановлення і сумісність

У Cursor — `/add-plugin pstack`, далі `/setup-pstack` і `/poteto-mode`. У Claude Code — `/plugin marketplace add cursor/plugins`, потім `/plugin install pstack@cursor-plugins`. Команди Claude Code мають префікс `/pstack:`. Claude Code отримує згенерований пакет із `harness/pstack/`. Конфігурації ролей моделі зберігаються в `~/.cursor/rules/pstack-models.mdc` або `~/.claude/rules/pstack-models.md`. Адаптер мапить `Task` на `Agent`, а делегування з хмарним середовищем — на ізоляцію worktree. Функції, специфічні для Cursor, зокрема Bugbot і автоматизації, пропускаються. `/deslop`, `control-ui` та `control-cli` постачає `cursor-team-kit`. [README](https://github.com/cursor/plugins/tree/main/pstack), [адаптер Claude Code](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md), [Cursor Team Kit](https://github.com/cursor/plugins/tree/main/cursor-team-kit).

У перевіреній версії для коду, прози й оцінювання базовий варіант — Opus 5.5 xhigh, для простих механічних змін — Opus 5.5 high. Типова панель включає Fable 5.2, Opus 5.5 і Gemini 4 Neon. Поза панеллю Fable запускається за явним вибором або після двох невдалих спроб Opus на тому самому завданні. Ці значення налаштовуються за ролями. [Налаштування і моделі](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/SKILL.md).

### 22 playbooks

| Сценарій | Playbooks |
| --- | --- |
| Зрозуміти систему або зібрати діагностичні дані | `investigation`, `runtime-forensics`, `trace-forensics` |
| Змінити код або перевірити підхід | `bug-fix`, `feature`, `refactoring`, `prototype`, `visual-parity` |
| Виміряти й покращити продуктивність | `perf-issue`, `hillclimb` |
| Змінити поведінку агента | `authoring-a-skill`, `eval` |
| Підготувати, супроводити й злити PR | `opening-a-pr`, `babysit`, `shipping` |
| Вести кілька PR або довгий запуск | `autonomous-run`, `autopilot-full`, `autopilot-stack`, `multi-phase-plan` |
| Керувати станом роботи | `session-pickup`, `pause-safely`, `worktree-cleanup` |

`hillclimb` веде послідовність виміряних експериментів за однією метрикою. `autopilot-stack` готує перевірені PR для оператора, `autopilot-full` включає merge. `shipping` перевіряє стек і зливає перевірену послідовність від базового PR. `figure-it-out` підходить для нетипової роботи, якій треба сформувати власну перевірювану процедуру. [Директорія playbooks](https://github.com/cursor/plugins/tree/main/pstack/skills/poteto-mode/playbooks), [посібник](https://github.com/cursor/plugins/tree/main/pstack/docs/guide).

### Скіли з таблиці README

| Призначення | Команди |
| --- | --- |
| Вибрати процедуру й налаштувати режим | `/poteto-mode`, `/poteto-help`, `/setup-pstack`, `/figure-it-out`, `/automate-me` |
| Уточнити намір і відновити контекст | `/in-your-own-words`, `/sharpen`, `/recall`, `/ketchup`, `/ketchup-video`, `/bro` |
| Зрозуміти реалізацію, причини або наслідки | `/how`, `/why`, `/teach`, `/blast-radius` |
| Спроєктувати, розподілити й переглянути | `/architect`, `/arena`, `/swarm`, `/interrogate` |
| Реалізувати й відредагувати | `/tdd`, `/typescript-best-practices`, `/no-comments`, `/unslop`, `/technical-writing`, `/make-bot-ui` |
| Зафіксувати рішення й навчання | `/reflect`, `/correct`, `/show-me-your-work` |
| Налаштувати й підтримувати перевірку | `/benchmark-checklist`, `/create-verification-skill`, `/maintain-verification-skill`, `/create-formal-verification-skill`, `/maintain-formal-verification-skill`, `/statechart` |

`/how` читає реалізацію, `/why` шукає історію рішення в комітах і PR, `/teach` поєднує обидва. `/architect` починає з коду, який викликатиме новий API. `/arena` дає кілька незалежних спроб на однаковому завданні, `/swarm` роздає різні частини, `/interrogate` перевіряє висновки рев’ю доказами. Runtime verification працює з реальним застосунком та картою функцій. Formal verification виділяє конкретну властивість системи. `/statechart` відображає переходи й контрприклади для моделі TLA+. [Файли скілів](https://github.com/cursor/plugins/tree/main/pstack/skills), [посібник із проєктування](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/04-design.md), [посібник із перевірки](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/06-verify-and-ship.md).

### 24 принципи

| Група | Принципи |
| --- | --- |
| Основні | **Laziness Protocol** — найменша достатня зміна. **Foundational Thinking** — спочатку модель даних. **Redesign from First Principles** — інтегрувати нову вимогу в основу дизайну. **Attack the Premise** — перевірити спільне припущення кількох невдалих виправлень. **Subtract Before You Add** — спершу прибрати зайве. **Minimize Reader Load** — скоротити шари й прихований стан. **Outcome-Oriented Execution** — сходитися до цільової архітектури. **Experience First** — орієнтуватися на досвід користувача. **Exhaust the Design Space** — порівняти прототипи. **Build the Lever** — створити відтворюваний інструмент для повторюваної роботи |
| Архітектура | **Model the Domain** — представити правила предметної області структурою. **Boundary Discipline** — перевіряти зовнішні дані на межі. **Type System Discipline** — виключити некоректні стани типами. **Make Operations Idempotent** — однаковий результат за повторів. **Migrate Callers Then Delete Legacy APIs** — мігрувати виклики й прибрати замінений API. **Separate Before Serializing Shared State** — спочатку прибрати спільний запис |
| Верифікація | **Prove It Works** — виконати реальну дію. **Fix Root Causes** — знайти першу точку виникнення збою. **Sequence Work into Verifiable Units** — підтверджувати кожен зріз. **Test Behavior, Not Implementation** — перевіряти спостережувану поведінку. **Explain the Number** — встановити, що саме виміряв бенчмарк |
| Делегування | **Guard the Context Window** — залишати в головному контексті висновки. **Never Block on the Human** — рухатися самостійно в межах зворотних рішень |
| Навчання | **Encode Lessons in Structure** — закріплювати уроки типами, архітектурою, перевірками або скриптами |

Повний текст кожного принципу відкривається зі [сторінки принципів](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/08-principles.md). Посібник має десять глав від налаштування й дослідження коду до нічних запусків, адаптації режиму та перевірки змін скілів. [Зміст посібника](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/README.md).

## 3. Lauren Tan — All Code Is Slop (Except Mine)

17:31, AI Engineer CODE 2026, 11 листопада. Позначки нижче належать окремому кліпу. Повна стенограма організаторів використовує час трансляції. [Офіційна стенограма](https://ai.engineer/code/2026/talks/lauren-tan), [слайди й розділи](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine).

| Фрагмент | Що в ньому |
| --- | --- |
| Початок і приблизно 2–5 хв | Довіра до середовища агента починається з архітектури й API. Наступні шари — типи, лінтери, компілятори й тести, потім runtime та формальна верифікація. Текстові правила зберігають рекомендації, які потребують судження. Наявний код сам слугує прикладом для агентів |
| Приблизно 5–10 хв | У клієнтському фреймворку Dune команда обмежує `useEffect` внутрішніми модулями та забороняє неправильні імпорти між Electron main і renderer. Таймери, що маскували невідповідність між декларативним та імперативним кодом, і коментарі, які виправдовували ці таймери, показують, як тимчасовий патерн стає взірцем. Повідомлення лінтера має вести до підтримуваного рішення |
| Приблизно 10–13 хв | Агент запускає застосунок і керує ним через CLI або драйвер. Карта функцій пов’язує слова користувача з конкретними частинами UI. Скріншоти й відео показують роботу сценарію, statechart — дозволені переходи. Для окремих інваріантів команда експериментує з model checking, доказами алгоритмів і property-based тестами |
| Приблизно 13:30–15:10 | Tan повідомляє близько 11 000 командних PR за місяць, приблизно один стабільний реліз на день, близько 227 учасників у жовтні, частку revert близько 0,5% і покращення старту клієнта, введення тексту та роботи з чатами. На початку вона окремо говорить про приблизно 3 000 власних PR. Це показники зі слів авторки |
| **15:21** | Після повторюваної помилки додати виконуваний запобіжник, прибрати накопичені приклади проблемного патерну й посилити перевірку продукту. Автоматичний цикл відтворює якість кожного свого запуску |
| Приблизно 16:10–17:00 | Приклад команди Grok Bot — новий реліз запускає Cursor Project, який вправляє реальні сценарії застосунку, створює PR з виправленнями і може їх автоматично злити. Передумови в її кейсі — вкладення в архітектуру, статичний аналіз і перевірку поведінки |

[Початкове відео з позначкою 15:21](https://www.youtube.com/watch?v=O_zcc6Xl12g&t=921s), [звірка часу за слайдами кліпу](https://shared.btbytes.com/2026/all-code-is-slop-except-mine.html).

## 4. Eric Tech — Pstack: How a Cursor Engineer Ships Code With AI

Eric розкладає Pstack на шість стадій. Ця схема описує його прочитання версії того часу. Карта Eric зараз позначає Cursor plugin **0.15.17**, тоді як перевірений маніфест показав **0.15.44**. [Відео](https://www.youtube.com/watch?v=4wBVuj2an8E), [авторська карта](https://erictechpro.github.io/super-board/pstack/), [індексована розшифровка і таймкоди](https://moderncreator.app/2026-10-15-eric-tech-pstack-how-a-cursor-engineer-ships-code-with-ai).

| Час | Стадія | Що показано |
| --- | --- | --- |
| 00:00–00:55 | Вступ | Походження Pstack і карта життєвого циклу |
| 00:55–02:10 | Plan | Вивчення існуючого коду й історії перед стартом. Для greenfield Eric воліє планувальні скіли Matt Pocock або Superpowers |
| 02:10–03:16 | Design | Почати з типів та інтерфейсів, дати кільком моделям однакове завдання, зіставити варіанти й звести оцінки |
| 03:16–05:33 | Build | Падаючий тест перед виправленням, дисципліна TypeScript, очищення дифа, перевірка застарілих коментарів |
| 05:33–08:18 | Test | Запуск продукту й доказ на E2E-сценарії, незалежні перевірки через swarm і критичне читання дифа |
| 08:18–09:54 | Deploy і Maintain | Підготувати PR до рев’ю, розібрати коментарі та конфлікти й довести до merge. Для моніторингу після релізу на карті є окрема прогалина, Eric згадує власний `super-collect` |
| 09:54–11:51 | Реклама | Blotato, автоматизація соцмереж через MCP |
| 11:51–12:36 | Додаткові скіли | Маршрутизація, вибір моделей, відновлення контексту та пояснення простою мовою |
| 12:36–14:56 | Принципи | Перевірити вихідне припущення після повторення бага. Виразити допустимі стани типами. Завантажувати принципи за потреби |

Різниця з поточним README важлива практично. Маршрутизатор називається `/poteto-mode`. Поточна лінійка команд включає `/ketchup` і `/bro`. `/deslop` належить Cursor Team Kit. В актуальному Pstack є підтримка власних runtime та formal verification скілів, тоді як стадія Maintain на карті Eric стосується моніторингу продукту після merge. [Поточний README Pstack](https://github.com/cursor/plugins/tree/main/pstack#skills).

## 5. Kun Chen — L8 Principal’s Agentic Engineering Workflow

45:46, 20 червня. Chen демонструє власну роботу й повідомляє про темп близько 40–50 PR на день. [Відео](https://www.youtube.com/watch?v=iQyg-KypKAA), [автоматичні субтитри з таймкодами](https://github.com/chung-ta/youtube-transcripts/blob/main/l8-principals-agentic-engineering-workflow.md).

| Час | Що демонструє |
| --- | --- |
| 00:00–09:16 | Термінальне середовище WezTerm, tmux і Neovim. tmux зберігає сесії, вкладки й панелі. Редактор потрібен для навігації, читання коду, пошуку файлів і ручних точкових правок |
| 09:16–11:25 | Працює з Claude Code, Codex CLI, Pi й OpenCode. Демонструє на Claude Code, а процедури тримає переносимими між інструментами |
| 11:25–20:14 | Глобальна пам’ять з особистими уподобаннями, проєктна — з термінами, структурою, тестовими шляхами та домовленостями. Використовує спільний вміст `CLAUDE.md` і `AGENTS.md` через симлінк. Умовні процедури виносить у скіли, щоб повний текст завантажувався за потреби. Сторонні скіли оцінює за поведінкою, витратами та ризиком від інструкцій. [Експерименти ProgramBench](https://github.com/kunchenguid/programbench-bench) |
| 20:14–24:37 | Голосовий ввід через локальний Open Super Whisper. URL і шляхи зручніше друкувати. AXI підлаштовує CLI та формат виводу під агента. Для своїх завдань GitHub Chen повідомляє про приблизно 3× токенних витрат і понад 2× затримки з MCP порівняно з CLI. [Каталог AXI](https://axi.md/), [інструменти автора](https://github.com/kunchenguid/kun/blob/main/TOOLS.md) |
| 24:37–28:23 | У демо High Bit об’єднує дві схожі кнопки й обговорює систему досягнень. Lavish відкриває HTML-артефакт із варіантами в стилі продукту. Людина позначає елементи, пише коментарі біля них, вибирає варіант і повертає рішення агенту. [Lavish](https://github.com/kunchenguid/lavish-axi) |
| 28:23–33:55 | Віддає реалізацію агенту. No Mistakes у свіжому worktree відновлює намір, підтягує актуальну базу, запускає незалежне рев’ю, перевіряє сценарій E2E, додає потрібні зміни документації, проганяє lint, відкриває PR і супроводжує CI. У PR залишаються докази, підсумок змін і оцінка ризику. Людина приймає продуктові рішення й поглиблює рев’ю за потреби. [No Mistakes](https://github.com/kunchenguid/no-mistakes) |
| 33:55–36:43 | `gnhf` веде довгу ітераційну роботу з ціллю, умовою зупинки та лімітами ітерацій або токенів. У демо агент пробує High Bit з позиції дитини, знаходить одну проблему юзабіліті, виправляє її й повторює цикл. Після запуску Chen переглядає коміти. [Good Night, Have Fun](https://github.com/kunchenguid/gnhf) |
| 36:43–40:20 | Treehouse видає окремий git worktree кожній сесії, показує зайняті копії та повторно використовує вільні, зберігаючи кеші й залежності. [Treehouse](https://github.com/kunchenguid/treehouse) |
| 40:20–45:46 | Firstmate дає одну точку входу для кількох репозиторіїв. У демо розкладає додавання команди оновлення CLI в три паралельні задачі, запускає їх у tmux і worktrees, застосовує No Mistakes, а в головній сесії продовжує обговорювати пріоритети відкритих issues. [Firstmate](https://github.com/kunchenguid/firstmate) |

Автоматичні субтитри спотворюють окремі власні назви. Назви проєктів звірено з [профілем та інструментами автора](https://github.com/kunchenguid).

## Спільний потік і відповідність цьому репозиторію

Синтез джерел. **Намір і критерій приймання → процедура за типом задачі → ізольована реалізація → виконувані перевірки → докази роботи → рішення про інтеграцію → закріплення повторюваних уроків.** Pstack описує роботу агента всередині задачі, Lauren Tan показує, як кодова база відсікає цілі класи помилок, а Kun Chen показує, як керувати багатьма такими задачами та переглядати їх наслідки.

| Практика з джерел | Що вже видно в `agents-workflow` |
| --- | --- |
| Планування продуктового рішення у Chen | `/grill-me`, `/to-spec`, `/to-tickets` |
| Контекстне делегування і перевірка в Pstack | `/implement`, Explorer, Implementer, Tester, Reviewer і Merger |
| Ізоляція агентів у Treehouse та No Mistakes | `worktree-up.sh` і `worktree-down.sh`, Docker і клонування стану dev-БД |
| Виконувані обмеження Tan | `verify.sh`, перевірки меж і контрактів, хук перевірки перед завершенням |
| Довгі запуски Pstack і Chen | `afk-loop.sh`, граф залежностей тікетів |
| Закріплення уроків у проєкті | `/update-agents` для пам’яті. Pstack `/correct` додає зв’язок між класом помилки та виконуваним запобіжником |

Локальна відповідність звірена з [README](./README.md) і назвами наявних скілів та шаблонів. Найвиразніші додаткові ідеї, які видно з цього порівняння, — карта користувацьких сценаріїв із посиланнями на докази в PR, журнал рішень для довгих запусків і явне відображення «повторювана помилка → перевірка, яка її ловить».
