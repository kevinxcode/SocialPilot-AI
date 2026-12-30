# SocialPilot AI

A Chrome extension (Manifest V3) that writes marketing posts with AI and publishes them to Threads, Facebook and Instagram, and answers WhatsApp chats. It manages several businesses (**projects**) side by side, each with its own products, training material, accounts and schedule. You can publish by hand, on a schedule, or with a fully automatic **Autopilot** (for example, 2 posts a day).

- **AI:** Ollama (local, free), NVIDIA API Catalog (credits) and OpenRouter (free and paid models). A Smart Router handles Auto, Manual, Free-Only and Offline modes. The Cost Guard tracks spending with daily caps.
- **Publishing:** posts go out through browser automation (RPA) in your own logged-in Chrome profile. There is no Meta API and no password storage.
- **Safety:** a post is marked Published only after it is seen on the feed. A retry never reposts without checking the feed first. Numbers and prices that are not in the knowledge base are rejected.

![Dashboard with Autopilot status, items that need attention, agent activity and WhatsApp numbers](docs/screenshots/dashboard.png)

## Features

The screenshots show a made-up business with sample data.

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
- **Self-repair:** when a site renames a button, a local Qwen model can find it again. The new rule is kept only after a post is confirmed.

### WhatsApp

Copilot drafts an answer for you to send. Autopilot answers new private messages by itself, using only your approved material, and hands complaints, payments and requests for a person over to you.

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
   3. **Media Library:** click **Import folder** and choose `C:\locale\intelij\londy-artifacts-marketing\app-marketing`. Dependency and hidden folders such as `node_modules` and `.git` are skipped.
3. Write posts in **AI Content Studio**, or turn on **Settings → Autopilot**.

After every update, reload the extension in `chrome://extensions`. Otherwise Chrome may keep running the old version in the background.

Chrome must stay open and logged in for scheduled posts to go out. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## WhatsApp AI

After building, reload SocialPilot in `chrome://extensions` and reopen the dashboard. WhatsApp Web uses an optional shortcut and a Chrome side panel. If the panel cannot open, the shortcut opens the dashboard.

1. Select **WhatsApp AI → Pelatihan AI** and choose the correct brand. Import the CuciQu homepage, a text-based PDF, TXT or Markdown file, or add an FAQ. Select and correct relevant excerpts, then approve. The AI retrieves these entries at answer time. Approved entries are shared with the brand's content tools. Remove outdated prices before approving replacements. Use **Uji jawaban AI** with a fictional customer question.
2. In **Pengaturan**, choose Manual or Copilot. Enable **Pintasan di WhatsApp Web** for the optional shortcut. Open one WhatsApp Web tab, select a private text conversation and scroll to its newest message.
3. Click **SocialPilot AI → Baca chat aktif**. Copilot sends up to six recent messages plus selected brand information to your configured AI providers when you request a draft. Use Offline mode and Ollama for local processing. Obtain customer permission and avoid entering confidential information.
4. Review the source titles and edit the draft. **Isi draf di WhatsApp Web** checks the conversation and latest message again. Press Send yourself in WhatsApp. Groups, attachments and bulk sends are unsupported. If WhatsApp changes its layout, check that the expected chat and text were recognized.
5. Manage leads in **Pelanggan**. A sales draft marks a new contact as interested. Local history stores up to 40 messages per contact, plus notes, on this Chrome profile without application-level encryption. It is separate from cloud sync and general backups. Open the contact's privacy section to delete its local history. Web takeover disables suggestions for that contact.

6. For automatic replies, open **Kotak Masuk WhatsApp** and click **Mulai Autopilot semua chat**. Chrome asks which tab to share: pick WhatsApp, so Autopilot goes on while that tab is covered. The picture is not stored or sent. Keep both tabs open. A session ends after 15 replies or 60 minutes by default. Chats marked **Perlu admin** wait for you. WhatsApp may restrict numbers that reply automatically.

For replies without an open browser see the [WhatsApp Cloud API setup guide](docs/WHATSAPP-CLOUD.md). The server has a separate inbox and takeover controls under **WhatsApp AI → Pengaturan**. It starts paused. Customers can type **ADMIN** to request a human or **STOP** to opt out. Never expose the local admin endpoint publicly.

## AI team

Open **AI team** (**Tim AI**) to choose a model for each role. Refresh models in **AI Providers** first. A role with a pinned model uses only that model. Select **Use Autopilot** to restore the default routing. Offline and Free-Only restrictions still apply.

- **Writer** drafts Autopilot posts. Enable **Settings → Autopilot → Multi-agent** to have the **Editor** review drafts that pass local checks. Each review adds a model call. Rejections trigger revisions, up to three drafts per slot. A failed or unreadable review skips the slot. This switch does not review comments or manually scheduled posts.
- **Researcher** compares saved trend and competitor ideas from the last 30 days with optional competitor examples. Paste actual examples since the agent does not open links.
- **Analyst** compares published formats over the last 30 days and proposes a one-week experiment. Missing engagement measurements are distinct from zero.

Run the Researcher and Analyst manually for the selected brand. These calls send relevant brand details and evidence to the chosen model, even when scheduled posting is off. The latest report replaces the previous one for that role and brand. Choose **Use for Writer** to share it with future Autopilot drafts for up to seven days from generation. Withdraw it at any time. The activity panel retains the latest 200 decisions locally.

All four roles share the Autopilot daily budget on this device. Each paid call reserves an estimated amount before it starts. Reported usage replaces the estimate. Missing usage or an uncertain timeout can leave the estimate in the daily total. Paid models without pricing are blocked. Check provider billing for the final charge.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev build with hot reload (load `dist/` unpacked) |
| `npm run build` | Production build into `dist/` |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit and fixture tests |
| `npx tsx scripts/check-providers.ts` | Live provider check (keys read from env: `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `OLLAMA_HOST`) |

To refresh the screenshots above, run `npm run build` and then `node tests/e2e/readme-shots.mjs`. It uses a temporary Chrome profile with sample data.

## Project layout

```
src/
  background/        service worker: alarms, queue tick, messages, Ollama origin rule
  content/rpa.ts     content script injected into the automation window
  services/
    ai/              providers (Ollama, NVIDIA, OpenRouter), AIRouter, ModelRegistry, CostGuard
    content/         brand context, prompts, generation, parsing, validation (claim check)
    media/           folder import, autopilot media picking
    publishing/      queue, retry, posts, fingerprint, rpa/{dom, engine, selectors, tabDriver, RpaPublisher}
    autopilot/       planner (daily slots), runner (generate → validate → schedule)
    analytics/       stats from our own records
    storage/         Dexie DB, settings (chrome.storage), export/import
  pages/             dashboard pages
  popup/             compact popup
tests/               Vitest (unit, DOM fixtures, UI)
docs/                setup, schema, testing, limitations, original prompt, design spec, plan
```

## Docs

- [Setting up AI providers](docs/SETUP-AI.md)
- [Setting up RPA publishing](docs/SETUP-RPA.md)
- [Data schema](docs/SCHEMA.md)
- [Status](docs/PROJECT-STATUS.md) · [Test summary](docs/TEST-REPORT.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md)
- [Architecture](docs/ARCHITECTURE.md) · [Agents](docs/MULTI-AGENT.md) · [Research](docs/AI-RESEARCH.md) · [Content strategy](docs/CONTENT-STRATEGY.md) · [Training](docs/TRAINING-CENTER.md) · [WhatsApp](docs/WHATSAPP-AI.md)
- [Testing record of version 0.1](docs/TESTING.md)
- [Limitations](docs/LIMITATIONS.md)
- [Design spec](docs/superpowers/specs/2026-11-09-socialpilot-ai-design.md) · [Original prompt](docs/original-prompt.md)
