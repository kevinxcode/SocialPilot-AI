# SocialPilot AI

A Chrome extension (Manifest V3) that writes marketing posts with AI and publishes them to Threads, Facebook and Instagram, and answers WhatsApp chats. It manages several businesses (**projects**) side by side, each with its own products, training material, accounts and schedule. You can publish by hand, on a schedule, or with a fully automatic **Autopilot** (for example, 2 posts a day).

- **AI:** Ollama (local, free), NVIDIA API Catalog (credits) and OpenRouter (free and paid models). A Smart Router handles Auto, Manual, Free-Only and Offline modes. The Cost Guard tracks spending with daily caps.
- **Publishing:** posts go out through browser automation (RPA) in your own logged-in Chrome profile. There is no Meta API and no password storage.
- **Safety:** a post is marked Published only after it is seen on the feed. A retry never reposts without checking the feed first. Numbers and prices that are not in the knowledge base are rejected.

![Dashboard with Autopilot status, items that need attention, agent activity and WhatsApp numbers](docs/screenshots/dashboard.png)

## At a glance

| Overview | Market research |
|---|---|
| ![AI models on one side, Threads and Facebook on the other, with the AI Content Studio](docs/linkedin/cover.png) | ![Scored topics, trends, competitors and performance](docs/linkedin/research.png) |

| Plan and follow up | Threads results |
|---|---|
| ![Content calendar and WhatsApp leads by stage](docs/linkedin/marketing.png) | ![Threads interactions up 1,166% and views up 240% in 90 days](docs/linkedin/growth.png) |

The results chart shows the author's own Threads account from October 3 to December 31, 2026, compared with the 90 days before. It covers all activity on the account, not only posts made with this app.

## Features

The screenshots below show a made-up business with sample data.

### Content

Write a brief and get three variations to edit, schedule or publish. The calendar shows every post by month, week or day, and you can drag a post to another date.

| AI Content Studio | Content Calendar |
|---|---|
| ![Brief on the left, generated variations on the right](docs/screenshots/studio.png) | ![Month view with published and scheduled posts](docs/screenshots/calendar.png) |

| Research & Trends | Scheduled Posts |
|---|---|
| ![Topics with a score, the problem they solve and their evidence](docs/screenshots/research.png) | ![Queue of posts waiting to be published](docs/screenshots/scheduled.png) |

- **Research** scores topics from your own FAQ, post results, trends and websites, and shows the evidence for each one.
- **Publishing** covers Threads (posts and comments), Facebook Pages and Groups, and Instagram. Exact duplicates in the queue are removed.
- **Self-repair:** when Threads or a Facebook Group renames a button, a local Qwen model can find it again, for posts and comments. The new rule is remembered only after the post is confirmed.
- **MolmoWeb (optional, off by default):** a local vision model that reads the screen when a Threads button moves. When it is off, it is never used.

### WhatsApp

Copilot drafts an answer for you to send. Autopilot answers new private messages by itself, using only your approved material, and hands complaints, payments and requests for a person over to you.

- **Runs while covered:** share the WhatsApp tab once at the start, and Autopilot goes on when you switch to another tab. Without sharing it pauses and continues when WhatsApp is visible again.
- **Honest when it does not know:** it says so and adds one link from your own website. If the next question has no answer either, the chat goes to you.
- **Private by default:** only Ollama reads customer messages, until you allow an external AI provider for that project.

| WhatsApp Inbox | WhatsApp Leads |
|---|---|
| ![Chat list, conversation and the Autopilot start button](docs/screenshots/whatsapp.png) | ![Leads by stage, from new to customer](docs/screenshots/wa-leads.png) |

### Knowledge and products

The AI answers and writes from material you approve: websites, documents, FAQs and corrections. Each project has its own products, prices and content share.

| Training Center | Products |
|---|---|
| ![Approved entries with source, category and version](docs/screenshots/training.png) | ![Products with price, priority and content share](docs/screenshots/products.png) |

### Automation and results

| Automation of all projects | AI team |
|---|---|
| ![Autopilot, queue and cost per project, with an emergency stop](docs/screenshots/automation.png) | ![A model for each role, reports and agent activity](docs/screenshots/agents.png) |

![Analytics: published posts, success rate and engagement](docs/screenshots/analytics.png)

## Quick start

```bash
npm install
npm run build          # produces dist/
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select `dist/`.
2. Click the extension icon, then **Dashboard**. Set up three things:
   1. **AI Providers:** pick an Ollama model, or paste an OpenRouter or NVIDIA key, then click **Test connection**. See [docs/SETUP-AI.md](docs/SETUP-AI.md).
   2. **Social Accounts:** enter your Threads profile URL and your Facebook Page URL and name. Then run **Check login** and **Run dry run**. See [docs/SETUP-RPA.md](docs/SETUP-RPA.md).
   3. **Media Library:** click **Import folder** and choose the folder with your images and videos. Dependency and hidden folders such as `node_modules` and `.git` are skipped.
3. Write posts in **AI Content Studio**, or turn on **Autopilot** in the menu.

The app is in Indonesian by default. Change it under **Pengaturan → Bahasa aplikasi** (Settings → Language). This README uses the English names.

An account is optional: click **Continue without an account** to keep everything on this computer, or see [docs/SETUP-CLOUD.md](docs/SETUP-CLOUD.md) to sync several computers.

After every update, reload the extension in `chrome://extensions`. Otherwise Chrome may keep running the old version in the background.

Chrome must stay open and logged in for scheduled posts to go out. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## WhatsApp AI

1. **Add material.** Open **Training Center** and import your website, a text-based PDF, TXT or Markdown file, or write an FAQ. Check the excerpts and approve them. The AI answers only from approved material, so remove old prices first.
2. **Set up the account.** In **WhatsApp Settings**, enter a label for your WhatsApp account and set **Reply mode** to Copilot. In Manual mode the AI stays out.
3. **Answer with Copilot.** Open a private chat in WhatsApp Web, then click **Read active chat** in **WhatsApp Inbox**. Review the draft, click **Insert draft in WhatsApp Web**, and press Send yourself.
4. **Answer with Autopilot.** Click **Start Autopilot for all chats**. When Chrome asks which tab to share, pick WhatsApp. The picture is not stored or sent. Keep the dashboard and WhatsApp tabs open.

Good to know:

- A session ends after 15 replies or 60 minutes. You can change both limits in **WhatsApp Settings**.
- Messages that arrived before the start are skipped, unless you turn on **Also answer messages already waiting**.
- Chats marked **Needs admin** wait for you. **Give chats back to the AI** returns the ones that are safe to continue.
- Customers can type **ADMIN** for a person or **STOP** to end automatic replies. Groups are skipped.
- `qwen3.8:27b` gave the best answers in our tests. The smaller `qwen3:8b` misunderstood some short questions.
- Up to 40 messages per contact are stored in this Chrome profile, without encryption. You can delete them per contact.
- WhatsApp may restrict numbers that reply automatically.

More detail is in [docs/WHATSAPP-AI.md](docs/WHATSAPP-AI.md) (Indonesian).

To reply while Chrome is closed, see the [WhatsApp Cloud API guide](docs/WHATSAPP-CLOUD.md). It needs a Meta business number and your own local server, and it starts paused. Never expose the local admin endpoint publicly.

## AI team

Open **AI team** to choose a model for each role. Refresh models in **AI Providers** first. A role with a pinned model uses only that model. Select **Use Autopilot** to restore the default routing. Offline and Free-Only restrictions still apply.

- **Writer** drafts Autopilot posts. Turn on **Multi-agent** on the **Autopilot** page to have the **Editor** review drafts that pass local checks. Each review adds a model call. Rejections trigger revisions, up to three drafts per slot. A failed or unreadable review skips the slot. This switch does not review comments or manually scheduled posts.
- **Researcher** compares saved trend and competitor ideas from the last 30 days with optional competitor examples. Paste actual examples since the agent does not open links.
- **Analyst** compares published formats over the last 30 days and proposes a one-week experiment. Missing engagement measurements are distinct from zero.

Run the Researcher and Analyst manually for the selected project. These calls send relevant project details and evidence to the chosen model, even when scheduled posting is off. The latest report replaces the previous one for that role and project. Choose **Use for Writer** to share it with future Autopilot drafts for up to seven days from generation. Withdraw it at any time. The activity panel retains the latest 200 decisions locally.

All four roles share the Autopilot daily budget on this device. Each paid call reserves an estimated amount before it starts. Reported usage replaces the estimate. Missing usage or an uncertain timeout can leave the estimate in the daily total. Paid models without pricing are blocked. Check provider billing for the final charge.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev build with hot reload (load `dist/` unpacked) |
| `npm run build` | Production build into `dist/` |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit and fixture tests |
| `node tests/e2e/core.mjs` | One of the browser tests in `tests/e2e/` (build first; needs `npx playwright-core install chromium` once) |
| `npx tsx scripts/check-providers.ts` | Live provider check (keys read from env: `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `OLLAMA_HOST`) |

To refresh the screenshots above, run `npm run build` and then `node tests/e2e/readme-shots.mjs`. It uses a temporary Chrome profile with sample data.

## Project layout

```
src/
  background/        service worker: alarms, queue tick, messages, Ollama origin rule
  content/           scripts injected into the automation window and WhatsApp Web
  dashboard/ layouts/ pages/ components/   dashboard
  popup/ wa-panel/   compact popup and the WhatsApp side panel
  services/
    ai/              providers (Ollama, NVIDIA, OpenRouter), AIRouter, ModelRegistry, CostGuard
    autopilot/       planner, runner (generate → validate → schedule), comments, editor, reports
    content/         prompts, generation, parsing, validation (claim check)
    knowledge/       website and document import, search in approved material
    research/        topic sources, scoring and history
    publishing/      queue, retry, posts, fingerprint, rpa/ (browser automation, self-repair, MolmoWeb)
    whatsapp/        inbox, answers, Autopilot, tab sharing, privacy
    projects/ products/ media/ analytics/ agents/ cloud/ storage/
tests/               Vitest (unit, DOM fixtures, UI) and e2e/ (Playwright)
docs/                setup, schema, testing, limitations, design
scripts/             provider check, WhatsApp server, QA report
```

## Docs

- [Setting up AI providers](docs/SETUP-AI.md)
- [Setting up RPA publishing](docs/SETUP-RPA.md)
- [Cloud sync](docs/SETUP-CLOUD.md) · [Instagram](docs/INSTAGRAM.md) · [WhatsApp Cloud API](docs/WHATSAPP-CLOUD.md)
- [Data schema](docs/SCHEMA.md)
- [Status](docs/PROJECT-STATUS.md) · [Test summary](docs/TEST-REPORT.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md)
- [Architecture](docs/ARCHITECTURE.md) · [Agents](docs/MULTI-AGENT.md) · [Research](docs/AI-RESEARCH.md) · [Content strategy](docs/CONTENT-STRATEGY.md) · [Training](docs/TRAINING-CENTER.md) · [WhatsApp](docs/WHATSAPP-AI.md)
- [Testing record of version 0.1](docs/TESTING.md)
- [Limitations](docs/LIMITATIONS.md)
- [Design spec](docs/superpowers/specs/2026-11-09-socialpilot-ai-design.md) · [Original prompt](docs/original-prompt.md)

## License

[MIT](LICENSE)
