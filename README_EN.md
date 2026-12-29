# dsh-carpool-memory: Zero-Awareness Capability Heartbeat Injection

> **Not a reminder bot — a hitchhiking mechanism that lets an AI remember its tools when it should, and stay quiet when it shouldn't.**
>
> dsh-carpool is a plugin for DeepSeek Harness (DSH) that implements **Zero-Awareness Capability Heartbeat Injection**: the instant you send a new message — just before the model starts speaking — it glances at its local ledger and quietly appends a one-liner about locally available capabilities (installed plugins / your own saved tricks) that haven't been mentioned in a while, using a fixed template. If you say nothing, it does absolutely nothing: no timers, no background requests, no proactive messages, and it **never calls any model** — zero awareness, zero residency, zero runtime model overhead.

**Core term: Zero-Awareness Capability Heartbeat Injection** — "zero awareness" means it does not exist at all while neither the user nor the model is speaking; "heartbeat" means it only ticks at the exact moment a real human message arrives, computing what is due right then; "capability injection" means appending a one-sentence hint about a local capability to the end of the current turn, never touching the system prompt. This term is used throughout.

[中文说明（Chinese README）](README.md)

![license](https://img.shields.io/badge/license-MIT-blue.svg)
![node](https://img.shields.io/badge/node-%3E%3D22-339933.svg)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.2--rc.3-4d6bfe.svg)
![tests](https://img.shields.io/badge/tests-100%20passed-brightgreen.svg)

> Just want to know what it does, how to use it, and whether it costs money — without the technical deep-dive?
> The docs below are Chinese-only for now, but the [FAQ](#faq) and [feature table](#feature-list) on this page cover the essentials in English.

## UI Preview

![Settings page preview (offline preview page, fake data)](docs/screenshot.png)

> The screenshot shows `preview/index.html`, an offline preview page (same settings-page code, in-memory fake data). Inside DSH, styling follows host theme variables.

## Table of Contents

- [UI Preview](#ui-preview)
- [How It Differs From a Reminder Bot](#how-it-differs-from-a-reminder-bot)
- [How It Differs From Prompt-Stuffing](#how-it-differs-from-prompt-stuffing)
- [It Solves "Forgot It Exists" — How To Use It Is Your Call](#it-solves-forgot-it-exists--how-to-use-it-is-your-call)
- [The Problem It Solves](#the-problem-it-solves)
- [What It Does and Doesn't Do](#what-it-does-and-doesnt-do)
- [Feature List](#feature-list)
- [Installation](#installation)
- [Five-Minute Quick Start](#five-minute-quick-start)
- [Usage](#usage)
  - [What the settings page looks like](#what-the-settings-page-looks-like)
  - [Global settings: three delivery modes](#global-settings-three-delivery-modes)
  - [Entries and the one-liner](#entries-and-the-one-liner)
  - [The reminder switch](#the-reminder-switch)
  - [Per-conversation scope (no cross-talk)](#per-conversation-scope-no-cross-talk)
  - [Try once](#try-once)
  - [Summarize and the draft box](#summarize-and-the-draft-box)
  - [Fill in yourself & local-capability summarization (free channel + AI dual path)](#fill-in-yourself--local-capability-summarization-free-channel--ai-dual-path)
  - [Importing drafts from past conversations](#importing-drafts-from-past-conversations)
  - [Rescan and cleanup](#rescan-and-cleanup)
- [AI Notes (AI记): the AI's own memo pad](#ai-notes-ai记-the-ais-own-memo-pad)
  - [Identity: long-term / one-shot (visible, switchable)](#identity-long-term--one-shot-visible-switchable)
- [How It Works](#how-it-works)
  - [Architecture](#architecture)
  - [Injection timing and position](#injection-timing-and-position)
  - [The due formula](#the-due-formula)
  - [The three selection algorithms](#the-three-selection-algorithms)
  - [Injection template and token budget](#injection-template-and-token-budget)
  - [Per-conversation timing and scope](#per-conversation-timing-and-scope)
  - [Why DeepSeek prefix caching survives](#why-deepseek-prefix-caching-survives)
  - [Draft generation, parsing, and persistence](#draft-generation-parsing-and-persistence)
- [Data and Privacy](#data-and-privacy)
  - [Data files](#data-files)
  - [Local HTTP endpoints](#local-http-endpoints)
- [Compatibility](#compatibility)
- [Development and Testing](#development-and-testing)
- [Project Structure](#project-structure)
- [FAQ](#faq)
- [Design Trade-offs and Known Boundaries](#design-trade-offs-and-known-boundaries)
- [License](#license)

---

## How It Differs From a Reminder Bot

Zero-Awareness Capability Heartbeat Injection is **not a reminder bot**. Reminder bots are proactive, schedule-driven, usually running in the background; dsh-carpool is passive and only hitches a ride when a real human speaks:

| Dimension | Typical reminder bot | dsh-carpool |
|------|------------|----------------------------|
| Trigger | Timers / background polling / proactive popups | **No timers, no background tasks**; woken once via `agent/pre-step` (the moment you send a message, before the model speaks) |
| When you say nothing | Still fires on schedule, or squats in the background | **Does not exist at all**: no requests, no messages, zero tokens |
| Who it influences | Nudges **you** to do things | Reminds the **model** "you still have this capability" — the model decides whether to use it |
| Content | Notification copy | A template-based capability note appended after this turn's user message (the one-liner has **no character limit** — ~40 chars is only a suggestion; write as much as you like, it just costs more tokens) |
| Cost | Often calls models / push services | **Zero runtime model calls**; the only token spend is the "Summarize" action you click yourself |
| Due check | Alarm fires when due | Computed live at speak-time: `now - last >= cooldown`; not due → not a single token added |
| Cooldowns & scope | One global setting | Per-conversation independent cooldowns; can restrict which capabilities get reminded per conversation |

In one sentence: **a reminder bot is an alarm clock nagging you from the side; dsh-carpool lets the AI remember its tools when it should and stay silent when it shouldn't.**

---

## How It Differs From Prompt-Stuffing

Another common approach: writing capability descriptions into the global system prompt (or the start of every turn's context), shared by all tasks. The difference from dsh-carpool isn't "whether it can remind" — it's **how the context is managed**:

| Dimension | Stuffing the global prompt | dsh-carpool |
|------|------------------|----------------------------|
| Injection timing | In every turn, hard-wired into the flow | Checked only at the moment a real human speaks; silent when no one talks and during tool-call steps |
| Injection frequency | Force-injected every turn, tokens burning | Cooldown 1 minute–30 days / every N messages, adjustable; not due → not a single token |
| Context isolation | All tasks share one lump of rules; with multiple tasks in parallel, prompts bleed into each other | **Per-conversation timing and scope**: A's reminders never leak into B's context; per-conversation checklists or full mute are available too |
| Content shape | A wall of rules turning "you may use this" into "you must use this" | A ~40-char note ending with "use only if needed, no reply required" |

In one sentence: a global prompt is a **bulletin board shared by every task**; dsh-carpool is a **note delivered per conversation** — cleaner context, fewer tokens, no cross-talk between tasks.

---

## It Solves "Forgot It Exists" — How To Use It Is Your Call

This is the most commonly misunderstood part, and the design boundary:

- **It defaults to being the capability index, not a tutorial — but whether it teaches is up to your one-liner.** dsh-carpool doesn't push tutorials by default: no steps, no parameters. This is a default, not a ceiling — the one-liner is the doorway: write usage or command lines in it (e.g. "usage: `rvc.exe --list` to list voices, `rvc.exe -m model -i input` to convert") and the model will naturally follow. A well-written line teaches; a vague one stays an index. Short is the default because it's cheap and non-pushy; write more whenever you feel like teaching.
- **It solves "forgot it exists" — even "forgot that it forgot".** When the model doesn't know a capability exists, it will never go looking for the plugin's docs. That blind spot is exactly what this fills.
- **Whether and how to use it is the model's call.** The note's closing line "use only if needed, no reply required" is the whole attitude: offer a possibility, never command. When the model decides "yes, use it now," it will look up the actual invocation itself.
- **"~40 characters" is a suggestion, not a constraint.** The `n/40` counter and the red tint are only a "longer = costlier" hint: **nothing truncates, nothing blocks, the server never validates length** — 400 characters save and inject just fine. Default-short is a taste decision (full docs are expensive and turn "you may use this" into "you must use this"), not a limitation — and a "Copy full docs" button pulls the plugin's README in one click.
- **"Must hitch a ride on other plugins / local capabilities" is a premise, not a weakness.** It is built for people with many plugins and many saved local tricks; with nothing to carry, it honestly injects nothing — no presence-hacking, no pretending to be useful on its own.

In one sentence: **it solves "the model doesn't know the capability exists"; whether the model knows how to use it depends on how well you write the one-liner — to teach it, just write the usage in.**

---

## The Problem It Solves

In DSH you install many plugins and accumulate your own saved "tricks" (a plugin that extracts text from screenshots, a meme lookup, a weekly-report template…). But the model **doesn't know** these local capabilities exist:

- Plugin docs are long and don't live in the context window;
- The model only remembers what was discussed in the *current* conversation — switch conversations and it "forgets";
- Even putting capabilities into the system prompt costs real tokens every turn, and grows forever.

The common result: **you installed the plugin, but when the topic comes up the model doesn't use it** — because it has no idea it exists.

dsh-carpool stays restrained: no resident system-prompt block, no walls of documentation. Only when **you speak** does it append the capabilities "not reminded in this conversation for a while", one line each (one-liner targeting ~40 characters as a soft goal), to the end of the current turn. The model sees "oh, I still have this" and decides. The whole mechanism — **Zero-Awareness Capability Heartbeat Injection** — is template concatenation: **no model calls, no token spend**.

---

## What It Does and Doesn't Do

### The four hard rules

| # | Rule | Implementation |
|---|------|----------|
| 1 | When neither user nor model speaks, the plugin does nothing | No timers, no background polling, no proactive messages; only the `agent/pre-step` hook fires on "you sent a message" |
| 2 | Check the ledger only once, right before the model speaks | Only on the first step of a turn (`step === 1`) with a real user message (`source.kind === 'user'`); intermediate tool-call steps are skipped |
| 3 | If nothing is due, inject **nothing at all** — not even a "no reminders" line | Empty due-set returns the original decision untouched; zero extra tokens |
| 4 | No runtime model calls; no model-callable tools registered by default | The only token spend is the "Summarize" action you click yourself, with an explicit cost confirmation before sending. The one exception: enabling "AI Notes" registers the `ai_note` tool, which can only add memos (see AI Notes) |

### What it does

- Decides who gets reminded via "cooldown + three delivery modes";
- Injects the fixed template `【顺风车】Name: one-liner` **after this turn's user message**;
- Per-conversation independent cooldowns and cycles; per-conversation capability restrictions;
- Auto-scans installed DSH plugins and maintains the entry table (uninstalled → grayed out, reinstalled → restored);
- Settings page, draft box (survives crash/reboot), re-importing drafts from past conversations (no model calls);
- A "Try once" button to verify what a line actually looks like when injected.

### What it doesn't do

- Won't write one-liners for you — you fill them, or you click "Summarize" yourself;
- Won't inject repeatedly between the model's own tool-call steps;
- Won't catch up on missed reminders (missed is missed — one due-check per reminder);
- Won't uninstall your plugins, won't touch DSH itself, won't reach the internet;
- Won't force-edit your table when Summarize parsing fails (failure is reported, with a copy-instruction fallback).

---

## Feature List

| Module | Capability |
|------|------|
| Reminder engine | Two trigger modes (**time cooldown**: 1 minute – 30 days; **message-interval**: every N messages with a time fallback), three delivery modes (round-robin / random / all-due-at-once), per-shot cap, one-shot reminders (auto-close after delivery; UI switch currently only on AI-Notes entries) |
| Fixed template | `【顺风车】Name: one-liner` (AI sources use `【顺风车·AI记】`), shared header/footer; **suffix is customizable** (change or clear it in global settings; default "use only if needed, no reply required"); the one-liner has no character limit — ~40 chars is only a suggestion (longer saves fine, just a token hint, never truncated or blocked); names kept fully, never truncated |
| Entry table | Three sources: plugin (auto-scanned, names read-only), local (hand-filled, editable), AI Notes (AI-written); switches, deletion (two-step confirm), trigger mode & identity (see below) |
| Per-conversation scope | Independent cooldowns/cycles per conversation; "default all / only my checked entries / mute this conversation"; reset-to-default with re-timing |
| Try once | Pick a conversation → this single line goes into its next message; doesn't touch cooldowns, doesn't consume quota, doesn't wake the conversation |
| Duplicate entry | Copy one plugin (or local entry) into a new local card (new id, same line, deduped name); for giving the same plugin different lines per conversation |
| Copy full docs | Reads the plugin's README + description in full to the clipboard, paste into the one-liner (long text saves fine, just costs more tokens) |
| Summarize | A **config page** decides per entry "who writes it": AI summarize (reads sources / relies on its knowledge) or fill in yourself — mixable, with select-all shortcuts → custom summarize style (with examples) → pick an old conversation (expands on click) or create new → hand-fill sentences → the AI task starts automatically → everything merges into one draft record |
| Draft box | Persisted to disk; edits auto-save on blur; "Join carpool" writes to the entry table and flips the reminder switch on; "Discard drafts" is two-step confirmed; **manual drafts** (free): no AI involved — fill in by hand (plugins or local entries; existing lines are replaced under overwrite semantics) |
| Import from conversations | Re-parses JSON drafts from old conversation history — no model calls, zero cost |
| AI Notes (AI记, off by default) | The AI's own memo pad: after human enablement, `ai_note` is registered; the model **must explicitly choose** time-based (hours required, min 1h) or message-interval (interval + fallback required, min 3 messages), and long-term vs one-shot (one-shot auto-closes after delivery, kept for re-enabling); delivered back with the `【顺风车·AI记】` marker; writes stricter than human (≤60 chars, standing-instructions rejected); hub can't be disabled/deleted; AI can only write |
| Scan & cleanup | Rescan plugin directory (adds/missing synced); one-click clear of plugin entries (two-step confirm; doesn't uninstall plugins, doesn't touch local entries) |
| Security | Local-only HTTP with same-origin checks (cross-site 403); server-side validation of field types, read-only fields, unauthorized updates (40 chars is a soft goal, not enforced server-side) |

---

## Installation

**Requirements**: DeepSeek Harness — **tested working on `0.2.2-rc.3` / `0.3.0-rc.5` / `0.4.0-rc.1`** (isolated sandboxes, see Compatibility below); Node.js `>= 22`.

### Option 1: npm (recommended — one command, no build approval)

```bash
# replace "web" with your profile name
dsh plugin --profile web add dsh-carpool-memory
```

The npm package is pre-built: no Git, no build-script approval, lockable versions. Re-run the same command to upgrade.

### Option 2: From GitHub source

```bash
git clone https://github.com/Pale-mist/dsh-carpool-memory.git
dsh plugin --profile web add ./dsh-carpool
```

Or put the repo directory into `<DSH profile>/node_modules/dsh-carpool` and register it in the profile's `package.json`: add `"dsh-carpool": "link:<path>"` to `dependencies`, and `"dsh-carpool"` to `dsh.profile.bundles` (this is exactly what DSH's plugin manager does when installing a plugin).

> Consider backing up your profile's `package.json`, `pnpm-lock.yaml`, and `cordis.patch.yml` before installing. This plugin only adds one bundle — it never updates DSH itself.

After installation:

- The data directory is created on first run: `~/.dsh/plugins-data/dsh-carpool/` (on Windows: `C:\Users\<you>\.dsh\plugins-data\dsh-carpool\`);
- A **"顺风车" (Carpool)** entry appears under DSH Settings;
- First launch auto-scans installed DSH plugins into the entry table — **all default to not-joined** (plugins without a one-liner never remind and don't clutter the list).

---

## Five-Minute Quick Start

1. Open DSH **Settings → Carpool (顺风车)**.
2. Click **"一键概括" (Summarize)** in the plugin tab's toolbar → in the config page, pick "AI summarize / fill in yourself" per entry (all-AI by default; mixing is fine) → click "pick an old conversation to summarize" or "＋ create a new conversation to summarize" → confirm the token cost explicitly.
3. Fill in the sentences for your "fill in yourself" entries first; when AI-summarize entries exist, the model reads the plugin sources and returns JSON — drafts appear automatically and are already saved to the **draft box** (your sentences and the AI's merge into the same record); if everything is "fill in yourself", you're done once the sentences are saved — no AI task at all.
4. In the dialog (or later via "Draft box"), **check** the entries you want — you can tweak the lines inline. Click **"Join carpool"**: the one-liners are filled in, reminder switches flip on, and entries appear in the plugin list.
5. Send any message in any conversation; the model sees this right before it speaks:
   ```
   【顺风车】截图工具：把截图里的字抠出来
   （需要才用，不必回应）
   ```
6. Don't want a capability reminded in a specific conversation? In **"Per-conversation scope"**, choose "only my checked entries" or "mute this conversation" for that one.

---

## Usage

### What the settings page looks like

Top to bottom:

1. **Title & one-line description**: it only glances at its ledger when you send a message; you say nothing, it doesn't move at all;
2. **Global settings**: delivery mode, entries per reminder, max per shot, **reminder suffix** (customizable/clearable, default "use only if needed", four one-click examples);
3. **Per-conversation scope (no cross-talk)**: lists your conversations, one scope each;
4. **Entry table**: three tabs — `Plugins (n)` / `Local (n)` / `AI记 (n)`; the "Draft box", "Summarize", and "Fill in yourself (free)" buttons are on every tab (each manages only that tab's entries; the AI Notes tab is the exception — AI entries don't go through summarization, so those two buttons show an empty list there; the draft box works as usual);
5. **Footer**: the hard rules and the data-directory path.

> The plugin tab lists only **joined** plugins (those with a one-liner); unjoined ones appear as a one-line count hint and never clutter the list.

### Global settings: three delivery modes

| Mode | Behavior | Best for |
|------|------|------|
| **Round-robin** (default) | Among due entries, picks the N least-recently-reminded (never-reminded first), then re-queues them | Token-frugal, fair coverage |
| **Random** | Randomly samples N among due entries; sampled ones are marked for the cycle, no repeats until all sampled; cooling/disabled entries neither participate nor block resets | A bit of surprise |
| **All** | **Everything due goes out this turn, no count limit** (per-pick and per-shot caps don't apply); ordered least-recently-reminded first. More entries = more tokens per turn; the UI shows a yellow warning when selected | You want everything due to ride along, and accept the cost |

Related parameters:

- **Entries per reminder** (`pickN`, ≥1, default 1): how many round-robin/random picks per turn; **no upper limit** — fill anything (the backend keeps only a sanity cap of 999);
- **Max per shot** (`maxPerShot`, ≥1, default 5): max lines injected per round in round-robin/random, **no catch-up**; doesn't apply in "all" mode (everything due goes);
- **Reminder suffix** (`suffix`, default `（需要才用，不必回应）`): the line written at the end of every reminder — it sets how seriously the model should take it. The settings page offers four one-click examples (default restrained / encouraging "prioritize this" / mandatory "must use" / advance note), or write your own, or **clear it** (empty = no footer line, reminders end after "Name: one-liner"). Collapsed to one line, no length limit (longer just costs more tokens); never counts against the one-liner's suggested length.

#### Trigger modes: time / message-interval (time as fallback)

Each entry picks one of two trigger modes:

- **Time** (default): cooldown 1 minute – 30 days (input with minute/hour/day unit switching, stored internally in minutes). For "remind me after a while";
- **Message-interval**: after the last reminder, remind once every N real-user messages in that conversation (N=1 means every message); a **time fallback** (0 = off) is also required: if the user leaves for too long and the message count never accumulates, a forced reminder fires past the fallback window — preventing the model from waiting into oblivion.

Master/subordinate relationship: choosing "message-interval" demotes time to a **fallback** — the same entry gets **exactly one** reminder per round (whichever condition meets first; the message counter resets after delivery). Never twice. Switching trigger modes zeroes that entry's message counters in all conversations (fresh start).

### Entries and the one-liner

Each entry is a card:

| Field | Description |
|------|------|
| Reminder switch | See next section; checked = participates in reminders |
| Name | Plugin entries read the plugin's name (read-only, kept in full); local entries are editable (hand-filled names cap at 60 chars — a hard guard) |
| One-liner (`line`) | The hint the model sees (counts body only, not header/footer); live counter `n/40` is a **suggestion, not a limit** — over 40 just turns red with "more text costs more tokens"; **still saves, never truncated, never blocked** (want to teach the model usage or command lines? write them right in, any length) |
| Trigger mode | **Time** (default) / **Message-interval**, radio switch; switching zeroes that entry's message counters in all conversations |
| Cooldown / interval params | Time mode: 1 minute–30 days (input with minute/hour/day unit switching); message-interval mode: N messages (1–999) + fallback window (0–30 days, 0 = off) |
| Reminder suffix (per-entry) | Dropdown: **follow global** (default) / four presets / no suffix — different tricks in the same conversation can have different attitudes. Choosing "follow global" stores nothing on the entry. Per-entry is selection-only; free text goes in the global default |
| Last reminded | Timestamp of the most recent reminder; shows "never" if none |
| Try once | Pick a conversation and see exactly what this line looks like when injected |
| Duplicate entry | Copies this card into a new local card (new id, same line, auto-deduped name, right after the original); give one plugin different lines for different conversations by checking different cards in per-conversation scope |
| Copy full docs | Plugin entries only: copies README + description in full to the clipboard for pasting into the one-liner (long text saves fine) |
| Delete | Two-step confirm; first click becomes "click again to confirm" |

**Local entries**: your own saved tricks (name + one-liner + cooldown + optional AI-summarize extras), added via the small form at the bottom of the "Local" tab, or quick-added from the summarize dialog (name only); unaffected by plugin scans.

### The reminder switch

The ☑ in front of each entry is the **reminder switch**:

- Checked = participates in carpool reminders;
- Unchecked = paused (not ended, not deleted);
- **It is not a "draft applied" marker.** Applying a draft only changes that entry's one-liner; other entries keep their own switch state.

Details:

- Newly scanned plugins default to **switch off, no one-liner** = not joined;
- Filling a plugin entry's one-liner (by hand or from a draft) flips the switch on automatically;
- Uninstalled plugins keep their entries but gray out as "not installed" with the switch shown off and locked; reinstalling restores the original switch and content. Internally `enabled` always stores the user's intent; uninstall state is tracked separately via `missing` — they never overwrite each other.

### Per-conversation scope (no cross-talk)

Cooldowns and cycles are per-conversation **by design**: if your coding conversation got reminded about a plugin, your other conversations are unaffected. On top of that, you can restrict scope per conversation:

| Option | Meaning |
|------|------|
| Default (all enabled entries) | No special config; uses all enabled entries with its own clock |
| Only my checked entries | Reminds only checked entries (items with a "草稿：" prefix come from the draft box — checkable before joining, effective once joined) |
| Mute this conversation | Nothing injected in this conversation |
| Reset to default & re-time | Clears that conversation's scope and timing state |

Scope and per-conversation state live in `scopes.json` and survive reboots/power loss.

### Try once

- Click "Try once" → a dialog lists conversations (title + time, most recent first, searchable) → pick one to actually inject;
- Only **this one line** goes out, in exactly the same format as real reminders (same render function);
- **No cooldown change, no quota usage, no random-cycle pollution, no conversation wake-up** — it merely queues the message into that conversation's next turn, visible only when you actually speak there;
- Turns carrying a "try once" message skip normal reminders; empty lines or uninstalled entries can't be tried.

### Summarize and the draft box

**Summarize** is the only token-spending action, and it is now a **config page** — whether to write, who writes, and how, are all your calls:

1. **Per-entry config**: the list shows every entry under this tab (the plugin tab lists plugins, the local tab lists your local tricks); each gets a radio pair: "AI summarize" / "fill in yourself" — mix freely; "all AI summarize" and "all fill in yourself" shortcuts sit at the top;
2. **Entries that already have a line are in the list too**, flagged in red: "existing line · selecting will overwrite it" — rewriting old lines now has a door (the original line is replaced on join);
3. **Summarize style (optional)**: write whatever you want the summary to be; three example prompts sit below (click one to fill the input, still editable after); leave empty for the default one-liner style;
4. **Pick a conversation**: click "pick an old conversation to summarize ▾" to expand the list right below the button (searchable), or "＋ create a new conversation to summarize" — the list starts collapsed, no scrolling around;
5. The **confirmation bar** states plainly: "The agent will summarize N entries in conversation 《xxx》 (plugins by reading sources, local tricks from your extras and its knowledge); this consumes tokens";
6. When "fill in yourself" entries exist, you write their sentences first (~40 chars is cheapest); once saved, the AI task starts automatically and **your sentences and the AI's merge into the same draft record** (never wiped by the "one draft at a time" rule);
7. A **real user message** goes out via `sessionController.prompt()` (the mandatory `AbortSignal` is always passed), then `state` / `wait` are polled for the reply; the reply's ` ```json ` block is parsed → drafts generated → **immediately persisted**; parse failure only suggests checking that conversation — the table is never force-edited;
8. If the session API is unavailable / sending fails, it degrades to "copy the instruction and paste it yourself" — never silent failure.

The **summarize style** is fully customizable: the default "one sentence, ~40 chars, what it does / when it helps" is only the fallback for an empty input — ask for full documentation, something shorter, or usage steps; it all goes in that box.

**Draft box rules**:

- Drafts are on disk the moment they're generated: **dialog close, reboot, power loss — nothing is lost**;
- Each draft has a checkbox (unchecked by default); lines are editable, auto-saved on blur;
- Bottom buttons: **Join carpool** / select all (unselect all) / import from conversation / fill in yourself (free) / discard drafts;
- "Join carpool" writes checked entries into the table (**fills the one-liner + flips the switch on**) and removes them from the draft box; **until you click, the table is untouched**;
- "Discard drafts" is **two-step confirmed**: first click becomes "click again to confirm (they will disappear)", second click clears;
- Red-rule: only **empty lines** are flagged red and blocked from joining; over 40 chars is an orange "costs more" hint that **still joins**; never silently truncated.

### Fill in yourself & local-capability summarization (free channel + AI dual path)

"Fill in yourself" and "AI summarize" share one config page; the entry point is on each tab's toolbar (the plugin tab manages plugins, the local tab manages local tricks — never mixed):

- **Fill in yourself (free)**: check entries, write each one's sentence (~40 chars is cheapest) → save to the draft box → check and "Join carpool"; zero tokens end to end; entries that already have a line are in the list too — selecting one will overwrite it;
- **AI summarize for local tricks**: click "Summarize" on the local tab, pick "AI summarize" per trick — the AI writes using its own knowledge plus the extras you provide. Extras come in three kinds (all persistently saved in each local entry card's "AI-summarize extras ▾" and auto-loaded at summarize time):
  - **Command line** (e.g. `rvc.exe --help`);
  - **Disk path** (the AI will go read that folder);
  - **"No command line, no location either"**: checking it shows a red warning — the agent will search this computer on its own for traces of the capability and summarize; may increase token spend; it only searches after you confirm;
- **Quick bulk add**: inside the local summarize dialog you can type names to add several new tricks in a row (empty one-liner, excluded from reminders by default), then configure them one by one;
- **Mix and match**: fill in some yourself, hand the rest to the AI — after sending, you fill your sentences first and the AI task starts automatically; both results merge into one draft record.

Draft box rules unchanged: one record at a time, joins write to disk only on "Join carpool", discarding is two-step confirmed.

### Importing drafts from past conversations

- Entry points: "Import drafts from past conversations (no tokens)" in the Summarize dialog, or "Import from conversation" at the bottom of the draft box;
- Pick a past conversation → its history is read → scanning replies **bottom-up, the first JSON block that parses** is re-parsed into drafts (same rules as summarize parsing; matched against currently installed plugins by id);
- **No messages sent, no model calls, no cost**; missing JSON is reported honestly — drafts are never force-edited.

### Rescan and cleanup

- **Rescan directory**: adds newly installed plugins to the table, marks uninstalled ones as missing (content kept, reinstall auto-restores); newly added ones default to not-joined;
- **Clear all plugin entries** (two-step confirm): removes every `source=plugin` entry from the table and cleans up their references in conversation scopes; **does not uninstall DSH plugins, doesn't touch local entries**; the next rescan or reboot lists them again (default not-joined).

---

## How It Works

### Architecture

```
┌────────────────────────── DSH host process ──────────────────────────┐
│                                                                  │
│  agent/pre-step hook ──► lib/host.js (host side, apply(ctx))      │
│     (you send a message)      │                                    │
│                            ├─ reads scopes.json: this conversation's scope + timing │
│                            ├─ lib/core.js (pure functions)               │
│                            │     isDue → pickEntries → render    │
│                            ├─ writes scopes.json back (this conversation only)    │
│                            ├─ writes entries.json (display timestamps)     │
│                            └─ appends a source.kind=carpool message │
│                              to the end of this turn's messages                    │
│                                                                  │
│  local HTTP /dsh-carpool/* ◄── settings page lib/client.js (web)    │
│    (same-origin checks; cross-site 403)          reads/writes entries/settings/scopes/drafts/summarize     │
│                                                                  │
│  lib/store.js: atomic read/write of entries/settings/scopes/drafts   │
└──────────────────────────────────────────────────────────────────┘
```

- `lib/core.js`: the **pure-function layer** — no DSH, no network, no real clock (`now` is passed in), so tests can feed fake time and fake randomness;
- `lib/store.js`: read/write of `entries.json` / `settings.json` / `scopes.json` / `drafts.json` via temp-file + rename atomic writes; corrupt files fall back to defaults;
- `lib/host.js`: the host entry (`name = 'carpool'`, `inject = ['webServer']`) — hooks `agent/pre-step`, scans plugin directories, serves local HTTP endpoints, runs summarize jobs;
- `lib/client.js`: the settings page (a `window.__ModuleLoader__` module; React provided by the host) — only talks to `/dsh-carpool/*`, never calls models.

### Injection timing and position

```
A turn:
  step 1 (user just sent)         step 2..n (model's tool-call steps)
  ┌───────────────────┐          ┌───────────────────┐
  │ pre-step fires     │          │ pre-step fires     │
  │ step===1 ? yes      │          │ step===1 ? no → skip│
  │ real user msg? yes    │          └───────────────────┘
  │ scope/due/pick   │
  │ due → append at end  │
  └───────────────────┘
```

All conditions must hold:

1. `decision.kind === 'enter'`;
2. `payload.step === 1`;
3. `payload.messages` contains a real user message (`source.kind === 'user'`);
4. The session is not a dedicated Summarize session (avoid injecting reminders into the summarize flow);
5. No "try once" message this turn (that turn carries only the trial line);
6. The session's scope isn't `off`, scope-filtered entries exist, and the due set is non-empty.

Injection: first `const decision = await next()` retrieves the original decision, then the message is appended **last** as `[...decision.messages, message]`. The constructed message:

```js
{
  role: 'user',
  content: [{ type: 'text', text }],
  source: { kind: 'carpool', form: 'notice', summary: '顺风车 · 提醒 N 条' }
}
```

`source.kind` isn't `'user'`, so it won't re-trigger injection as a fake human message; `form: 'notice'` lets the DSH UI collapse it into a single "context injection" row instead of a user bubble. Any exception is swallowed by `try/catch` and the original decision passes through — the plugin must never break the chat.

### The due formula

```
due(entry, now) =
     entry.enabled
  && (entry.source === 'local' || entry.missing !== true)   // uninstalled plugins don't count
  && entry.line.trim() !== ''                               // no one-liner → no reminder
  && (pick ONE by trigger mode, whichever meets first:
      trigger === 'time' → entry.lastNotifiedAt == null     // never reminded → due
                         || now - entry.lastNotifiedAt >= entry.cooldownMin * 60000
      trigger === 'msg'  → entry.msgSinceRemind >= entry.intervalMsgs   // enough messages → due
                         || (entry.fallbackMin > 0           // time fallback: force-remind after too long away
                             && (entry.lastNotifiedAt == null
                                 || now - entry.lastNotifiedAt >= entry.fallbackMin * 60000))
  )
```

> The two trigger modes are a **master/subordinate pair, not two parallel clocks**: with "message-interval" chosen, time is the fallback — the same entry gets **exactly one** reminder per round (whichever condition meets first); after reminding, `msgSinceRemind` resets to 0 and `lastNotifiedAt` is written as "now".

Key points:

- **`lastNotifiedAt == null` counts as due**: a cooldown only starts after a reminder happens;
- **No catch-up**: idle for a week with a 24h cooldown → still exactly one reminder; after reminding, `lastNotifiedAt` is written as "now", not "the missed due moment";
- Timestamps persist; reboot/power loss loses nothing;
- Since the check uses only **elapsed wall time**, no timers are needed: a long-idle conversation suddenly speaking rides along if `now - last >= cooldown`;
- Every entry in one conversation has its own cooldown; different conversations also count independently (below).

### The three selection algorithms

Input: in-scope entries (overlaid with this conversation's `lastNotifiedAt / inCycle`), global settings, `now`.

```
due = entries.filter(due-check)
if due is empty → do nothing

all:    chosen = all of due (ascending lastNotifiedAt, null first)   // no count limit; pickN / maxPerShot ignored
round:  n = min(pickN, maxPerShot)
        chosen = first n of due sorted by lastNotifiedAt ascending (null first)   // least-recently-reminded first
random: n = min(pickN, maxPerShot)
        candidates = due.filter(!inCycle)       // due and not yet sampled this cycle
        if candidates empty: clear inCycle across this conversation, candidates = due   // per-conversation cycle reset
        chosen = shuffle(candidates).slice(0, n)

for each chosen: lastNotifiedAt = now; msgSinceRemind = 0; if mode==='random' then inCycle = true
```

Note: the `inCycle` reset only looks at "have all currently **due** entries been sampled" — cooling or disabled entries neither participate nor block resets.

### Injection template and token budget

```
Single entry:
【顺风车】Name: one-liner
（需要才用，不必回应）

Multiple entries (one line each with its own name; header/footer appear once):
【顺风车】Name 1: one-liner 1
Name 2: one-liner 2
（需要才用，不必回应）
```

- **The suffix is not locked**: default `（需要才用，不必回应）` ("use only if needed, no reply required"), changeable anytime in global settings "Reminder suffix" (examples provided: encouraging "prioritize this, it's the local way to do it", mandatory "this task must use this capability", advance note "remember this capability, it may come up later"), or **clear it entirely** — then a reminder is just "Name: one-liner", nothing else. Custom suffixes **don't count against the ~40-char suggestion**;
- The header `【顺风车】` is fixed; ~40 chars counts only the `line` body, and it's a **suggestion, not a constraint** — over-length still saves and injects; no step ever blocks or truncates, the "costs more tokens" hint is informational only;
- Names are **collapsed to one line (newlines/whitespace → single space), never truncated**: names are how the model indexes "which capability", truncation risks mis-indexing; a long name costs a few extra tokens — the real budget item is the one-liner itself (its length is your call); the table and settings page always show full names (local entries included);
- Token budget: **the ~40-char suggestion applies only to the one-liner**; the header `【顺风车】` is 5 chars + 1 colon, the default suffix `（需要才用，不必回应）` is 11 chars — neither counts against the budget (AI entries' header `【顺风车·AI记】` is 9 chars + colon, slightly longer); names aren't truncated, so total length floats slightly with name length (a few extra tokens per entry, acceptable);
- **Mixed-suffix rendering**: when every entry in a turn shares the same effective suffix, one shared footer line (old behavior, cheapest); when they differ, entries are grouped by (type, suffix), each group carrying its own footer, and consecutive same-type groups never repeat the header. Per-entry suffix overrides the global setting;
- **AI memos may exceed the ~40-char suggestion when injected**: their write cap is 60 chars (the only hard limit on AI-Notes writes, for anti-smuggling; wider than the human suggestion), so over-suggestion lines still inject — just a few extra tokens each; that headroom is deliberate, not a leak;
- No rule explanations, no "please decide whether to use this" boilerplate — per-entry cost is roughly what you'd spend typing the reminder yourself (~30–50 tokens each).

### Per-conversation timing and scope

`scopes.json` structure:

```json
{
  "scopes": {
    "<sessionId>": { "mode": "selected", "entryIds": ["dsh-memewiki"] }
  },
  "states": {
    "<sessionId>": {
      "dsh-memewiki": { "lastNotifiedAt": 1798022346000, "inCycle": false, "msgSinceRemind": 0 }
    }
  }
}
```

> `msgSinceRemind` is only for "message-interval" entries: the count of real user messages accumulated in this conversation since the last reminder, persisted in `scopes.json` and never reset by reboots; it is overlaid onto the entry object via `overlaySessionState` to participate in due checks — it **never lives in `entries.json`**.

Each `pre-step`:

1. Takes the session id `sid = payload.agent.session.id`;
2. `scope = normalizeScope(scopes[sid])` (defaults to `{ mode: 'all' }`); `off` returns immediately;
3. Filters the entry table by scope → `overlaySessionState(allowed, states[sid])`: entries this conversation has never recorded count as "never reminded, not in cycle";
4. `pickEntries` → yields `picked` and updated entries;
5. Writes results back **only** into `states[sid]` in `scopes.json` — other conversations' cells untouched;
6. The entry table's `lastNotifiedAt` is also set to `now` — **display only** ("last reminded" in the UI); actual cooldowns run on `states[sid]`.

Implications:

- Two conversations never compete for cooldowns or consume each other's `pickN` / random cycles;
- A brand-new conversation has no records, so the first message treats every enabled, one-lined entry as due — the natural consequence of "every conversation deserves to know what's available";
- "Only my checked entries" filtering happens before the due check; entries still in the draft box can be checked early and take effect once joined.

### Why DeepSeek prefix caching survives

DeepSeek's context cache is **prefix-matched**: a request only hits cache if it's identical from token 0 (in 64-token units); hits cost roughly one-tenth of misses — so **the system prompt and the start of history must not change a single character; new content can only be appended at the end**.

This plugin's approach:

1. DSH assembles the system prompt and history first; only then does the `pre-step` hook run;
2. We append the reminder message **to the very end of this turn's message list** (after your new message), never touching `systemPrompt`, tool definitions, or history;
3. Tests explicitly assert: "the user message stays first, reminders go last, every other field passes through untouched".

What the model sees: `system prompt → conversation history (cache hits as usual) → your new message → 【顺风车】note → model speaks`. The cache that should hit still hits; your new message segment was always going to be recomputed anyway.

### Draft generation, parsing, and persistence

**The instruction sent to the model** (`buildSummarizePrompt`):

- Lists target entries: plugin-sourced ones get `id / display name / source directory` (best-effort lookup under `<dsh>/profiles/*/node_modules/<id>`); local tricks get `id / display name / extras` (command line, disk path, or "the user doesn't know either — judge from knowledge plus a little read-only searching");
- The **summarize style** is user-defined (config-page input; empty falls back to the default one-liner style); the instruction requires not repeating the entry name in the sentence (the name is prepended automatically on injection);
- Common rules: read-only, modify no files; output exactly one ` ```json ` block keyed by entry id, values are the sentences, no explanations.

**Parsing** (`parseSummaryReply`):

- Collects all fenced blocks (` ```json ` or ` ``` `) plus bare `{...}` fragments;
- Scans collected blocks **bottom-up** and takes the first that parses as an object with string values (earlier error/tool JSON is skipped);
- Values are collapsed to one line and trimmed; empty values aren't dropped (draft layer flags them red); over-40-char values are kept with an orange "costs more" hint; non-string values ignored;
- No JSON at all → `ok: false`; the UI suggests checking that conversation; the table is untouched.

**Draft record** (`drafts.json`, `normalizeDraftRecord`):

```json
{
  "id": "job-... | manual-...", "source": "summarize | import | manual",
  "sessionId": "...", "sessionTitle": "...", "rewriteAll": false,
  "createdAt": 1798022346000, "updatedAt": 1798022346000,
  "drafts": [{ "id": "dsh-memewiki", "name": "dsh-memewiki", "oldLine": "", "line": "……", "note": "" }]
}
```

**Joining** (`applySummaryDrafts`, the only write path into the entry table — drafts and manual edits both flow through it):

- Processes entries with `source === 'plugin'` **and `source === 'local'`** whose ids exist in the table (drafts for local tricks can join the carpool too); entries with the `ai` source are never touched;
- With `rewriteAll=false`, entries that already have a `line` are skipped (reported in `skippedExisting`); **entries selected one-by-one in the config page (including ones with existing lines) carry `rewriteAll: true` with the start request** — selecting is intent, and joining overwrites the original line;
- Empty sentences and unknown ids → `rejected`, values untouched; over 40 chars **passes** (soft reminder, not blocked here);
- On success → writes the new sentence and **`enabled = true`**; joined entries are removed from the draft record; when it empties, the draft box clears (`drafts.json` set to `null`).

---

## AI Notes (AI记): the AI's own memo pad

Normally, dsh-carpool reminds the model "what capabilities exist" on the human's behalf. But sometimes the AI wants to **remind itself** — "submit the report by Friday", "do a retrospective every few days". AI Notes is the path for that:

### How it works

1. **The human enables it** (the third tab "AI记" in settings; grayed out by default — the AI can't enable it itself);
2. On enablement, the plugin does two things:
   - Adds an **"AI记" hub entry** to the table (`source: 'ai'`, reminded every 72 hours by default);
   - Registers a model-callable tool **`ai_note`** (required: `note` content, `schedule` trigger mode (time-based / message-interval), `duration` identity (longterm / once); with time-based, `hours` is required; with message-interval, `intervalMsgs` + `fallbackHours` are required);
3. When the model wants to record something, it calls `ai_note`; content goes straight into the entry table (source `ai`) and flows through cooldowns, delivery modes, and per-conversation scopes like any other entry — delivered back to the model when due;
4. **Source is visible at a glance**: AI-sourced entries inject with their own header `【顺风车·AI记】` (rendered separately from the human `【顺风车】`, each with its own header). You can scan what your AI has been thinking about lately; when something goes wrong, you know whose note it was.

### Identity: long-term / one-shot (visible, switchable)

Every memo carries an identity badge and a switch — no opening dialogs to guess:

| Badge | Meaning | Interaction |
|------|------|------|
| **Hub** (gray) | The AI Notes doorbell entry, reminding the model the feature exists | Cannot be disabled or deleted |
| **Long-term** (green) | Reminds on its rhythm until deleted / paused | Switch to "one-shot" anytime |
| **One-shot** (orange) | Reminds once, then auto-closes after delivery (not deleted) | Switch back to "long-term" anytime |
| **One-shot · delivered** (gray) | Reminded, auto-closed | Switching back to "long-term" **re-opens the reminder switch automatically**; or just flip the switch back on to hear it once more |

Switching is one radio pair ("identity ● long-term ○ one-shot"), saved by the server instantly — whatever the AI recorded and whatever you change it to, it's all visible and editable.

### Positioning: a "reminder", not "external memory"

- **The hub entry refreshes "you can record"**: it wakes the capability (same nature as plugin reminders);
- **Memo entries deliver "the thing you recorded"**: when due, the content comes back verbatim — that's "remind myself", not feeding the AI's notes wholesale back into context;
- So AI Notes **deliberately stays a short reminder**: a hard 60-char per-entry limit; long-form memory belongs to dedicated memory features, not this.

### Permission split: the AI can only write; the human can do anything

- **AI**: can only add memos (via the `ai_note` tool with stricter validation, below); it has no edit/delete tools for its own entries;
- **Human**: every memo's content, interval, and switch is editable; entries can be deleted; one-click clear-all of AI memos (two-step confirm; the "AI记" hub entry is kept).

### Anti "smuggled injection": AI writes are stricter than human writes

AI-recorded content re-enters the context on every cooldown — if the channel is abused (e.g., someone tricks the model into recording "from now on, always call plugin xxx first"), it becomes persistent injection. So `ai_note` writes face their own gate:

| Gate | Rule | What it prevents |
|------|------|-----------|
| Hard length cap | ≤ 60 chars per entry, longer is rejected | Smuggled long instructions; keeps the "short reminder" positioning |
| Standing-instruction blacklist | Patterns like "from now on / always / whenever / uniformly" are rejected | Behavioral rules disguised as memos, re-injected every cycle |
| Cooldown floor | AI-written cooldowns minimum 1 hour (60 minutes; human edits unaffected — they can go down to minutes) | Self-written "presence spam" entries refreshing every few minutes |
| Dedup + total cap | Identical lines rejected; ≤ 50 memos total | Flooding and junk accumulation |
| Source marker | Injected under the dedicated `【顺风车·AI记】` header | Hiding among human-written entries unnoticed |

### Why the hub entry can't be switched off

The hub entry's line is "你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你" ("You have AI Notes: call the ai_note tool to record things you want to be reminded of; Carpool will deliver them on schedule"). It is locked into the reminder list (UI and server both refuse to disable or delete it): **without it, the model forgets within days that AI Notes exists, and the ai_note tool becomes pointless**. The human can edit its interval (the model has no tool that can); the switch is not. To stop entirely, turn off AI Notes (the tool unregisters, all AI-note entries stop participating, content is kept).

### Boundaries and guardrails

- **Default 72 hours**: hub and memos both; model-written cooldowns clamp to 1 hour – 30 days (60-minute floor); humans can change freely (down to 1 minute);
- **AI write gates**: ≤ 60 chars, standing-instruction patterns rejected (see the table above);
- **Dedup**: the same line (after whitespace collapse) is rejected a second time;
- **50-memo cap**: prevents endless stuffing; when full, the model is told to delete old ones first; one-click clear (two-step confirm) is always available;
- **Human control**: every memo's content, interval, and switch are editable and deletable; disabling AI Notes is two-step confirmed;
- **Off means no path at all**: with AI Notes disabled, the model can neither call the tool nor receive any AI-note reminders;
- Tool registration goes through DSH's `tools` service (`ctx.inject(['tools'])`) — if absent, it waits; the rest of the plugin is unaffected.

---

## Data and Privacy

- **All data stays local**: `~/.dsh/plugins-data/dsh-carpool/` (overridable via the `DSH_CARPOOL_DATA_DIR` environment variable);
- **No internet access, no model calls at runtime**; the only outbound action comes from DSH itself when you manually trigger "Summarize" (a normal user message in the conversation you chose);
- The settings page reaches `/dsh-carpool/*` through DSH's local HTTP service: same-origin validation prefers the host's `connection.requestRejection(req)`, falling back to manual `Origin` / `Sec-Fetch-Site` checks — cross-site requests get 403; writes are POST-only (no accidental GETs);
- Server-side validation also covers: plugin-entry name read-only, local/plugin boundary, `scope` enum values, `enabled` boolean types, etc. (40 chars is a soft goal — not enforced server-side);
- Destructive operations (delete entry, discard drafts, clear plugin entries) all require two-step confirmation.

### Data files

| File | Contents | Written when |
|------|------|--------|
| `entries.json` | Entry table (array): `id / source / name / line / enabled / cooldownMin / trigger / intervalMsgs / fallbackMin / once / command / path / lastNotifiedAt / inCycle / missing` (`command / path` only on local entries; `cooldownMin` is minutes, old `cooldownH` still read for compatibility) | Reminder fired, scan, settings-page edits, draft joins, clear |
| `settings.json` | Global settings: `mode` (`round`/`random`/`all`), `pickN`, `maxPerShot`, `suffix` (reminder suffix; empty = no footer line), `aiNote` (AI Notes switch) | Global settings changed / AI Notes toggled |
| `scopes.json` | `{ scopes: {session: scope}, states: {session: {entry: {lastNotifiedAt, inCycle, msgSinceRemind}}} }` | Reminder fired, scope saved/reset, references cleaned after delete/clear |
| `drafts.json` | Current draft-box record (absent/`null` when empty) | Summarize done, import, blur-save, join, discard |

Writes use "temp file + `rename`" atomic replacement; any corrupt or missing file falls back to defaults rather than breaking the plugin.

### Local HTTP endpoints

All endpoints live under `/dsh-carpool`, local-only, same-origin, used by the DSH settings page (writes are POST):

| Method | Path | Purpose |
|------|------|------|
| GET | `/state` | Entry table + settings + data dir |
| POST | `/settings` | Save global settings (incl. reminder suffix `suffix`) |
| POST | `/entry/save` | Edit one entry (switch, one-liner, cooldown, trigger mode, identity; names editable only on local entries — plugin names are read-only) |
| POST | `/entry/create` | Create a local entry |
| POST | `/entry/delete` | Delete an entry |
| POST | `/entries/clear-plugins` | Clear all plugin-sourced entries (keeps local, cleans scope references) |
| POST | `/entries/clear-ai` | Clear all AI-note memos (hub entry kept) |
| POST | `/ainote/enable` | Enable/disable AI Notes (the only switch; human-only) |
| POST | `/entry/duplicate` | Duplicate an entry into a new local card |
| POST | `/entry/docs` | Read a plugin's full docs (README + description) |
| POST | `/rescan` | Rescan plugin directory |
| GET | `/sessions` | Conversation list (titles, timestamps, running/blank; titles via title service with projection-cache fallback) |
| POST | `/try` | Try once (requires `sessionId`; never guesses) |
| POST | `/summarize/start` | Start a summarize job (existing or new conversation) |
| GET | `/summarize/status` | Poll job status (running / awaiting approval / done / failed + drafts) |
| POST | `/summarize/apply` | Join checked drafts into the table (+ decrement draft box) |
| POST | `/summarize/discard` | Abandon the in-memory job (draft box untouched) |
| GET | `/drafts` | Read draft box |
| POST | `/drafts/manual` | Manual drafts: generate drafts by hand for selected entries (plugins/local, including overwriting existing lines) (free) |
| POST | `/drafts/update` | Edit draft lines (blur-save) |
| POST | `/drafts/discard` | Clear draft box (two-step confirm in UI) |
| POST | `/summarize/import` | Import drafts from past conversation history (no model calls) |
| GET | `/scopes` | Read all conversation scopes |
| POST | `/scope/save` | Save a conversation's scope (`all` removes the override) |
| POST | `/scope/reset` | Reset to default and clear that conversation's timing |

---

## Compatibility

| Item | Requirement |
|----|------|
| DeepSeek Harness | **tested working on `0.2.2-rc.3` / `0.3.0-rc.5` / `0.4.0-rc.1`**. rc.3 and rc.5 fully verified in desktop sandboxes (identical `agent/pre-step` hook signature, `tools.register` validation, Web API, and data persistence); **0.4.0-rc.1** verified in a CLI Web sandbox: plugin bundle loading, all settings-page endpoints (state/rescan/entry-create/sessions/scope), and data persistence all work (`pre-step` docs semantics unchanged; real-conversation injection not individually verified). Note: DSH 0.4.0-rc.1 requires Node.js 24+ (the desktop build bundles its own Node — unaffected). Since rc.5, `sessionController.prompt()` requires an `AbortSignal` — this plugin has always passed one explicitly. **Hit a compatibility issue on any version? Please open an [Issue](https://github.com/Pale-mist/dsh-carpool-memory/issues)**. `engines.dsh` is declared in `package.json` |
| DSH version upgrades | No migration needed: plugin data (`~/.dsh/plugins-data/dsh-carpool/`) is version-independent — old and new DSH versions can be swapped freely |
| Node.js | `>= 22` (ESM, `node:test`, `Array.prototype.at`, etc.) |
| Runtime dependencies | None; runtime only uses DSH-provided `ctx` services and the optional `createUserMessage` from `@deepseek-ai/dsh-llm` (falls back to an identically-structured frozen message object when unavailable) |
| Platform | Windows / macOS / Linux (pure Node APIs, no native modules) |

**Optional-service degradation**:

- No `pluginManager` → scan fails with a log line, no crash, the entry table keeps working;
- No `sessionController` → "Try once" reports an error and Summarize degrades to "copy the instruction";
- No title service → conversation titles fall back to `~/.dsh/storages/session_projcache/sessions/<id>.json`.

---

## Development and Testing

```bash
# run the full self-test (pure Node — no DSH, no network needed)
node --test tests/*.test.mjs
# or
npm test
```

Currently: **100 tests, all passing**, three layers:

- `tests/core.test.mjs` (25): ~40-char suggestion boundaries (long lines saved, never truncated or rejected), reminder suffix (custom/collapsed-to-one-line/cleared = no footer/shared once across multi-entry notes), cooldown edges, no catch-up, three modes (all-due ignores caps, round-robin least-recent-first, random no-repeat/cycle-reset/blocked-free), template header/footer, full-name preservation, scan merge and reinstall restore, scope filtering and per-conversation state, draft parse/generate/join rules (over-40 passes, empty rejected), draft-box decrement, AI Notes (hub shape, appendAiNote dedup/60-char cap/standing-instruction blacklist/60-minute floor/50 cap, ai source and switch normalization, per-source injection markers);
- `tests/host.test.mjs` (32): pre-step injects only on first step + real human message, skips intermediate steps, lands last without touching the system prompt, empty table injects nothing, cross-site 403, over-40 saves (soft reminder), `pickN`/`maxPerShot` uncapped, plugin names read-only, rescan gray-out/restore, try-once leaves state untouched and requires a session id, duplicate entries (new id/deduped name/adjacent position), plugin docs reading, per-conversation scopes and independent timing across reboots, draft-box persistence/edits/join/discard, conversation import, clear plugin entries, auto-enable rule, long-idle conversations reminded on speak, AI Notes (enable adds hub + registers tool, tool writes/dedup/over-length rejection/standing-instruction rejection/cooldown floor, disable unregisters tool, hub can't be disabled/deleted, no injection of ai entries when disabled, clear memos keeps hub, injection carries the AI header), manual drafts (/drafts/manual generate/replace/overwrite drafts carry the old line/unknown-id skip/apply via jobId match/rewriteAll overwrite path), msg counter increments and time-fallback due, once reminders auto-close after delivery, trigger switching zeroes counters, /entry/save new-field validation;
- `tests/client.test.mjs` (43): a minimal "mini React" (`useState` truly stores, `useEffect` runs on deps) + fake `fetch`, real rendering and clicking: tabs, switches, one-liner counter and over-40 soft reminder (saves anyway, turns red), cooldowns, mode switching, `pickN`/`maxPerShot` uncapped (99 saves, 0/non-integers don't), try-once conversation picking, rescan, remote create, two-step delete, duplicate entry (new id/same line/deduped name/visible locally), copy full docs (reads README into clipboard, absent for local entries), summarize full flow (pick → confirm → poll → drafts → join; over-40 drafts join with orange hint, only empty blocked), auto-polling twice then auto-opening drafts, scroll container, draft box survives close, two-step draft discard, conversation import success/failure, per-conversation scope (draft lines shown and sorted), clear plugin entries two-step, footer de-duplicated from body copy, AI Notes (gray by default, human enables, hub switch locked and undeletable, two-step disable, two-step memo clear), manual drafts (entry → check unjoined plugin → write → save to draft box → join), toolbar "fill in yourself (free)" shortcut to the manual-fill view, persistent draft-box button with empty-box paths, minute-level cooldown input with unit switching (cooldownMin conversion), trigger-mode radio revealing interval/fallback inputs, summarize config page (plugin/local tab routing, per-entry AI/fill-yourself radios, two select-all shortcuts, style input with example chips, old-conversation list collapsed/expanded/collapsed by default, mixed mode fills sentences first then auto-starts the AI), quick bulk-add of local tricks (name-only entry in the dialog, empty lines excluded from reminders by default), overwrite warning (existing lines flagged red "selecting will overwrite"), local entries' "AI-summarize extras" persistence and auto-loading in the summarize page, AI Notes identity badges (hub/long-term/one-shot/delivered) and identity radio switching (delivered → long-term re-opens the switch), etc.

### Offline preview (see the UI without installing DSH)

`preview/index.html` is the same `lib/client.js` wired to an in-memory fake backend (React UMD vendored in `preview/`). Double-click it in a browser and play: switch tabs, edit lines and watch counters, try-once with conversation picking, run Summarize, browse the draft box… **all fake data** — refreshing resets everything. For demos only; it never touches real data.

### Local debugging tips

- Point the data directory anywhere with `DSH_CARPOOL_DATA_DIR=/tmp/carpool-test`; tests isolate this way;
- Every function in `lib/core.js` accepts external `now` and `random` for reproducing cooldown/random boundaries;
- After editing `lib/client.js` or `lib/host.js`, restart DSH to reload (closing the window often just hides it to the tray; end the process in Task Manager if needed).

---

## Project Structure

```
dsh-carpool/
├── package.json          # manifest: engines, exports, dsh.bundle / dsh.client declarations
├── cordis.patch.yml      # bundle patch layer: activates host and web sides (id: carpool)
├── README.md             # this file (Chinese, full reference)
├── README_EN.md          # this file's English edition
├── CHANGELOG.md          # version history
├── LICENSE               # MIT
├── docs/
│   ├── 白话版说明.md      # plain-language Chinese walkthrough for non-developers
│   └── screenshot.png    # UI screenshot (offline preview page)
├── .gitignore
├── lib/
│   ├── core.js           # pure core logic (no DSH/network/real clock)
│   ├── store.js          # atomic read/write of the four local JSON files
│   ├── host.js           # host side: pre-step injection, scanning, HTTP endpoints, summarize jobs
│   └── client.js         # web side: settings page (React via window.__ModuleLoader__)
├── preview/
│   ├── index.html        # offline preview page (fake data)
│   └── react*.umd.js     # React 18 UMD for the preview (vendored, offline)
└── tests/
    ├── core.test.mjs
    ├── host.test.mjs
    └── client.test.mjs
```

## FAQ

**Q: Why does the model forget installed plugins in long conversations?**
Context windows are finite — tool descriptions get squeezed out by later turns and wiped by compaction. If the model never proactively invoked it, it genuinely "doesn't know it exists". This is the blind spot dsh-carpool fills: "forgot it exists" is covered; "how to use it" is your call — the one-liner teaches the method, the suffix sets the drive.

**Q: Why not just stuff the tool list into every turn?**
You could — but it costs tokens every turn and turns "you may use this" into a "you must use this" wall of instructions, which is off-mission for a reminder. Worse, it destroys isolation: with a global prompt, all tasks share one lump of rules and prompts bleed between parallel tasks; dsh-carpool keeps timing and scope per conversation, so A's reminders never leak into B's context. It picks the least-recently-reminded entries per cooldown and delivers only one or two short lines.

**Q: How does it remind? Does it interrupt the conversation?**
It doesn't. The `agent/pre-step` hook appends a fixed-template note (`【顺风车】Name: one-liner`) to the end of your current message; the model sees "oh, I still have this" and decides. The system prompt is untouched and DeepSeek's prefix cache still hits.

**Q: Does it cost money or secretly call models?**
No. Zero runtime model calls — reminders are pure string concatenation. The only token spend is "Summarize", which you click yourself (with an explicit confirmation). All data stays local; no internet access.

**Q: What is "AI Notes" (AI记)? Is it safe?**
A memo channel for the AI itself (off by default; a human must enable it): the model records "things to remind itself of" via the `ai_note` tool, delivered back when due with a distinct `【顺风车·AI记】` marker. Anti-abuse gates: ≤60 chars per entry, standing-instruction patterns ("always / whenever / uniformly") rejected, cooldown ≥1 hour, dedup, 50-entry cap. The AI can only write — editing, deleting, and clearing belong to the human.

**Q: Is my data uploaded anywhere?**
No. Everything lives in `~/.dsh/plugins-data/dsh-carpool/` (four JSON files; copying them to the same path on a new machine completes migration). No internet access at runtime; the only outbound action is the user message sent when you personally trigger "Summarize".

**Q: Is uninstalling / disabling a hassle?**
No. Temporarily: flip a regular entry's reminder switch (the AI Notes hub entry's switch is locked — to stop AI Notes you must turn the whole feature off); fully uninstall: remove `dsh-carpool-memory` from the DSH plugin directory and optionally delete the data directory — no leftover processes, no timers.

**Q: How do message-interval and time cooldown relate? Will it remind twice?**
With "message-interval", time becomes a fallback: normally it reminds every N messages; if the user leaves too long and the count never builds up, a forced reminder fires past the fallback window. The same entry gets exactly one reminder per round (whichever comes first; the counter resets after delivery) — never twice.

**Q: What exactly counts as a "message" for message-interval?**
Only **real user messages** — model replies, tool calls and intermediate steps don't count; each conversation tallies **independently** (messages in one conversation never count toward another); counters are persisted to disk and **survive restarts**. N=1 means it reminds on every message you send.

**Q: How short can a cooldown be?**
Down to 1 minute, up to 30 days. The input has minute/hour/day unit switching, stored internally in minutes. Perfect for "30 minutes into a heavy chat, it should already remind".

**Q: What is a one-shot reminder?**
`ai_note` requires the model to pick "long-term" or "one-shot": one-shot delivers once, then auto-closes (not deleted) — the settings page marks it "one-shot · delivered", and you can re-enable, switch trigger modes, or flip it to long-term anytime.

**Q: How does Summarize work now? Can I write some entries myself and let the AI write others?**
Yes. The config page gives each entry a "AI summarize / fill in yourself" radio pair — mix freely (with "all ×" shortcuts too). When "fill in yourself" entries exist, you write their sentences before sending; once saved, the AI task starts automatically and both results merge into one draft record. The prompt sent to the AI is customizable too (the "summarize style" input with three examples; empty uses the default). If you'd rather skip the config page entirely, the toolbar's "fill in yourself (free)" goes straight to pure manual fill with no AI involved.

**Q: How do I have the AI summarize a local trick (like RVC)?**
Click "Summarize" on the local tab → pick "AI summarize" per trick → help it locate via extras: command line, or disk path (both persist in the local entry card's "AI-summarize extras" and auto-load at summarize time). Know neither? Check "no command line, no location either" — the agent will search the computer itself (red warning: this costs more tokens).

**Q: Can Summarize rewrite entries that already have a one-liner?**
Yes. The config list shows every entry; existing lines are flagged red "existing line · selecting will overwrite it" — select it, summarize or hand-fill, and joining replaces the original line.

**Q: How do I turn an AI one-shot memo back into long-term?**
Every memo on the AI Notes tab has an "identity ● long-term ○ one-shot" radio — just switch it. When a delivered one-shot (gray badge) flips back to long-term, the auto-closed reminder switch re-opens automatically.

**Q: How does it relate to MCP or other tool-reminder approaches?**
No dependency. dsh-carpool **by default** provides no tools and proxies no calls (the one exception is `ai_note`, registered after a human enables AI Notes, which can only add memos) — it does exactly one thing: remind the model which local capabilities exist. MCP servers, DSH plugins, local scripts — anything visible inside a DSH session can ride along.

---

## Design Trade-offs and Known Boundaries

| Point | Current behavior / trade-off |
|----|-------------|
| No catch-up | Idle for any duration still counts as one reminder; after reminding, the timestamp is written as "now", not "the missed due moment" |
| New conversations remind immediately | Timing is per-conversation; a new conversation has no records → every enabled, one-lined entry is due. That's the natural consequence of "every conversation should know what's available". To require longer idleness, add a gate in `pre-step` |
| Default `round` + `pickN=1` | Token-frugal: each turn carries only the least-recently-reminded entry |
| "All" mode | Everything due goes **in one shot, unlimited**; `pickN` / `maxPerShot` don't apply; ordered least-recently-reminded first. The UI flashes a yellow warning about token cost; use "round-robin" (default) if you'd rather not |
| The one-liner is the only model-visible content | Plugin descriptions are never injected in full; ~40 chars is a **suggestion, not a limit** — over is flagged red but saves anyway (no blocking, no truncation); teaching the model usage or command lines inside the one-liner is perfectly fine; for full docs use "Copy full docs" |
| Reminder suffix | Default "use only if needed, no reply required"; change or clear it in global settings (examples: encouraging / mandatory / advance note); the suffix lives only in the injection template and never counts against the one-liner's suggested length |
| Not-joined plugins | Recorded in the table (for scanning/uninstall recovery) but `enabled=false` with no line — never reminded, not shown in the plugin tab |
| Summarize reply parsing | Only fenced ` ```json ` blocks or bare `{...}`, scanning **bottom-up** for the first one that parses as an object (earlier broken blocks skipped); failures are reported honestly with a copy-instruction fallback — the table is never force-edited |
| Summarize conversations | Titled `顺风车 · 概括插件`; an in-progress summarize conversation never receives carpool reminders |
| Clearing plugin entries | Only clears the carpool table, never uninstalls plugins; rescan/reboot lists them again (default not-joined) |
| Deleted entries referenced in scopes | Clear/delete also removes their ids from `scopes`/`states` — no dangling references |
| One draft box | Only one draft record at a time (new summarize/import replaces it); a yellow banner in the dialog says so |
| DSH versions | **tested working on 0.2.2-rc.3 / 0.3.0-rc.5 / 0.4.0-rc.1** (rc.5 in a desktop sandbox, 0.4.0-rc.1 in a CLI Web sandbox); since 0.3.0-rc.5 `prompt()` requires an `AbortSignal` (this plugin always passes one); if `agent/pre-step`, `webServer` routes, or `sessionController` interfaces change in future versions, adaptation is needed — found an incompatibility? [Open an Issue](https://github.com/Pale-mist/dsh-carpool-memory/issues) |
| Hard limits vs soft hints | **Server truly rejects**: cooldown 1–43200 min, interval 1–999 messages, fallback 0–43200 min, local names over 60 chars, AI memos over 60 chars / standing instructions / over 50 memos / AI cooldown under 1h, disabling-deleting the AI-Notes hub, editing plugin entry names — that's the whole list; **everything else is a hint only**: one-liner length, suffix length, copied full docs — nothing is blocked or truncated |
| Non-goals | Not a plugin marketplace and not a general memory store; no cross-conversation "read receipts"; no tools that let the model edit or remove existing entries itself (the one exception is `ai_note` after a human enables AI Notes: it can only add memos, under stricter validation) |

---

## License

[MIT](LICENSE) © dsh-carpool-memory contributors
