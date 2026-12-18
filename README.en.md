# DeepSeek Harness Desktop

English | [中文](README.md)

[![build](https://github.com/xiaowei2025cqu23phy/dsh-desktop/actions/workflows/build.yml/badge.svg)](https://github.com/xiaowei2025cqu23phy/dsh-desktop/actions/workflows/build.yml)
[![release](https://img.shields.io/github/v/release/xiaowei2025cqu23phy/dsh-desktop)](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases)
[![license](https://img.shields.io/badge/license-custom-blue)](LICENSE)

A desktop client for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (Electron + TypeScript).

## What this is

The main window opens the official Harness Web UI for sessions, workspaces, files, approvals and experimental plugins. The desktop app hosts the service and adds a few ways to use it away from your desk.

- Receive notifications for approvals, questions and task results. Set quiet hours when needed.
- Pair a phone on the same LAN to read streaming replies and answer requests in the conversation.
- Run tasks through QQ, Telegram or a webhook. Manage access and budgets on the desktop.

Session data lives on the computer. Content sent to a model, paired device or bot travels over that channel.

## Contents

- [Download & Install](#download--install) · [Fresh-install in 3 steps](#-fresh-install-in-3-steps-for-new-machines)
- [Features](#features) · [Demos](#demos)
- [Quick Start](#quick-start) · [Feature Details](#feature-details)
- [Development](#development) · [Harness wire protocol](#harness-wire-protocol) · [Known Limitations](#known-limitations)
- [Credits](#credits) · [Support](#support)

## License & Terms of Use

This project is licensed under a **custom license** (see [LICENSE](LICENSE)). Core terms:

- **No commercial use**: No derivative project may be used for commercial purposes (except DeepSeek AI, the author, project contributors, and individuals/organizations with the author's explicit written authorization).
- **Must stay open source**: Any derivative project must publish its source code and comply with this license.
- **Broader grants**: The author reserves the right to grant broader terms (including commercial use) to specific individuals/organizations with explicit written authorization; without it, the default terms apply.
- Third-party dependencies (DeepSeek Harness, `@tencent-connect/qqbot-nodejs`, Electron, etc.) follow their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and "Credits" below.

## Privacy

- Release packages (installer exe / zip) contain only application code and runtimes — **no** local configuration, wallpapers, access tokens, API keys, session data, or logs.
- User wallpapers, tokens, and configuration live under the system user directory (`%APPDATA%/DeepSeek Harness Desktop`) and never enter the packages or the repository.
- The installer **never deletes user data**: uninstallation keeps `%APPDATA%` config and wallpapers (`deleteAppDataOnUninstall = false`).
- Building from source produces the same privacy guarantees.
- Release packages ship `LICENSE` and `THIRD_PARTY_NOTICES.md` under the install directory's `resources/` folder (same place for the portable zip).

## Download & Install

Download from [GitHub Releases](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases). Three forms:

| Form | File | Notes |
|---|---|---|
| **Installer (recommended)** | `DeepSeek-Harness-Desktop-Setup-*.exe` | NSIS installer; double-click to install; creates Start Menu and desktop shortcuts; optional install directory |
| Portable | `DeepSeek.Harness.Desktop-*.win.zip` | Extract and run; no installation; great for USB drives |
| From source | Clone repo, `npm install && npm start` | Build it yourself |

Uninstalling keeps user config and wallpapers (does not delete `%APPDATA%`); for a full cleanup remove `%APPDATA%/DeepSeek Harness Desktop` manually.

> The app targets **Windows x64**. The pinned harness declares support for Node.js `^24.22.3 || >=26.13.1`.
> The packaged build bundles the Electron runtime and uses its built-in `node:sqlite` — no external database needed. A system Node is only used for source builds/tests, and for hosting the harness via `npx`.
> Configure your model key in the embedded Web UI on first launch.

### 🆕 Fresh-install in 3 steps (for new machines)

The installer ships without the agent runtime and without any config/keys (by design — privacy first). On a new PC:

1. **Install Node.js (LTS)** — download the Windows Installer (.msi, matching the version range above) from https://nodejs.org/zh-cn/download and click through; or run `winget install OpenJS.NodeJS.LTS` in PowerShell. Verify with `node -v` in a new terminal. (Slow network? `npm config set registry https://registry.npmmirror.com`.)
2. **Install this desktop app** — download the installer above (or the portable zip) and run it.
3. Open **Settings → Models** and configure a provider and API key. When no models are configured, use the model setup button in the top bar.

> No manual dsh install needed: on first launch the desktop fetches the agent runtime via `npx`.
> Want the QQ bot too? Register a bot on the QQ Open Platform and paste AppID/Secret into Settings → Desktop → QQ bot (see [QQ-BOT.md](docs/QQ-BOT.md)).

> 📖 Step-by-step installation, configuration, phone and QQ-bot usage: [Hands-on Guide (bilingual)](docs/USAGE.md). Hook up DingTalk / Feishu / Home Assistant / iOS Shortcuts and more: [Integration Guide](docs/INTEGRATIONS.md). 🤖 Full QQ-bot guide (deploy/permissions/commands/FAQ): [QQ-BOT.md](docs/QQ-BOT.md). 📱 Phone PWA features: [PWA.md](docs/PWA.md).

## Features

### ✨ Highlights

- **Embedded Web UI** includes sessions, tools, and plugins. The desktop hosts a single harness instance and takes the address and login token from its own startup output.
- **Screensaver (system screensaver replacement)**: after N idle minutes, a fullscreen wallpaper + clock appears; click, key, wheel, or touch exits instantly (mouse movement does not, so a jittery mouse doesn't dismiss it). **Purely visual — it runs no agent task**, spending no tokens or CPU. Can be registered as the Windows system screensaver, with the previous settings backed up and restored.
- **Phone PWA** supports QR pairing, workspace groups, search, streaming Markdown, steering, model switching, exports and reconnection. Answer approvals and questions in the conversation.
- **Glass themes** offer three gradients with optional phone wallpaper from the desktop. The app shell can be cached over trusted HTTPS.
- **QQ / Telegram bot channels**: run tasks from private chat (in groups the bot chats only — every command and query is ignored); **proactive push** enabled (QQ 48h interaction window) — task done, failed, or needs approval, the bot comes to you; low-risk approvals carry inline **Allow/Deny buttons** (high-risk write/delete/exec operations are routed to the desktop for confirmation); access control is **disabling "allow being added as a friend" on the platform** (confirmed once on first enable) plus an optional **openid allowlist** (empty = unrestricted).
- **QQ bot experience (0.6.0+)**: workspace-less tasks merge into one per-user default task session (no more session spam; the same session is reused across restarts); pick a workspace with `任务 @workspace` or send tasks while inside a workspace chat; `进展` shows the phase (thinking/tool/output/done + product hint); tasks are silent by default, `播报` opts into live digests; robot chats (DM & groups) live in a visible "机器人对话" workspace; **groups are chat-only — commands and queries are ignored** (so strangers cannot read your data or drive your PC) with a safety reminder; archived sessions can be brought back anytime with `恢复 <sessionId>`; full command set & deployment/permission guide: [QQ-BOT.md](docs/QQ-BOT.md).
- **Default chat mode**: with one toggle, plain messages enter pure chat directly (no workspace bound) — no command prefix needed.
- **Unified settings** bring wallpaper, screensaver, notifications, budgets, mobile access and bots into **Settings → Desktop**. Manage providers and keys in **Settings → Models** and switch the default model from the top bar.
- **Per-surface wallpapers + beads pixel filter**: separate wallpapers for main window / phone / screensaver, crop editor, position offset, mask; import your own images and pixelate them locally (no copyright issues); five built-in packs (Deep Space / Beads / Starfield / Geometric / Cyber) applied to all three surfaces in one click.
- **Harness hosting** runs `@deepseek-ai/dsh@0.3.0-rc.4` on a port assigned by the OS and can restart the process after a crash.
- **Notifications and quiet hours** include separate switches for approvals, questions, task completion and failures.
- **Usage budgets** include daily and monthly limits, a cost multiplier and optional blocking of new bot, queued and scheduled tasks. Configured limits are checked after each turn.
- **Maintenance** includes configuration backups, diagnostics and updates. Expand the logs inside Harness service to see startup output and errors.
- **SQLite local storage**: activities, audit and the task queue live in local SQLite (`userData/local.db`, zero extra dependencies) with transactional writes and indexed queries; legacy JSON data migrates automatically on first launch.
- **System tray**: auto-start on boot, one-click screensaver, quick Web UI access, update notifications.

## Demos

**Desktop** opens the official session page. Settings in the top bar opens the [Desktop section](docs/screenshots/desktop-settings.png).

![Main window](docs/screenshots/desktop.png)

**Phone** lets you pair, find a session and pick up the conversation.

<p>
  <img src="docs/screenshots/pwa-connect.png" width="31%" alt="Pair by QR code or token">
  <img src="docs/screenshots/pwa-sessions.png" width="31%" alt="Search sessions and browse workspace groups">
  <img src="docs/screenshots/pwa-chat.png" width="31%" alt="Mobile conversation with a code block">
</p>

Screenshots use an isolated profile and sample messages.

## Quick Start

```sh
npm install
npm start        # build and launch the desktop app
```

The desktop starts `npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open` by default. It connects only to the loopback URL printed on that process's stdout.

## Feature Details

### Model switching

The "default model" dropdown in the top bar lists every configured provider and model:

- The top bar saves the default for new sessions through `settings/replace`. `session/selectModel` changes a single session.
- Manage providers, OpenAI-compatible gateways, keys and reasoning parameters in the embedded Web UI under **Settings → Models**. Existing settings remain in place.

### Desktop settings

Click **Settings** in the top bar to go straight to **Desktop** in the Harness settings dialog. Toggle the idle screensaver, desktop notifications and startup update checks inline. Click a row to open its native panel, then use **Back** or Esc to return.

The app loads the bundled plugin at startup. If the service is unavailable, the top bar opens the local drawer. Shift-click **Settings** to open it directly at any time. See the [installation and recovery notes](docs/DESKTOP-SETTINGS.md).

### Screensaver

Manage idle detection and system integration in **Settings → Desktop → Screensaver**.

| Setting | Description |
|---|---|
| Enable idle detection | Enter the fullscreen screensaver once idle passes the threshold |
| Idle minutes before trigger | Default 5 minutes |

The screensaver is a **pure screensaver**: a fullscreen wallpaper and clock. It starts no agent task, calls no model and spends no tokens. Its job is to cover the screen, not to run work for you unattended — use **Scheduled tasks** or a bot channel for that; they have their own switches and quotas.

**Exit: click, key, wheel or touch — all instant**; mouse movement does not exit (so a jittery mouse doesn't dismiss it). The main process also watches input, so it still exits even if the page hangs.

**Anti-bounce**: both the system-screensaver launch (`/s`) and idle auto-activation are subject to a 5-minute exit cooldown — once you dismiss it, neither will bring it back for 5 minutes. The manual top-bar button is exempt.

**Register as the Windows system screensaver**: after clicking "register as system screensaver", Windows' lock/timeout mechanism launches this app with `/s` straight into fullscreen (registry `HKCU\Control Panel\Desktop\SCRNSAVE.EXE`, no admin required; the previous setting is backed up before registering and restored on unregister. Clicking register again only updates the timeout — it never overwrites the saved backup).

### Harness service

The desktop manages only the instances it starts. It ignores the legacy `mode`, `port`, `url`, and `launchToken` settings. You can configure automatic startup, working directory, `DSH_HOME`, and shutdown behavior. A custom launch script must support `--port 0 --no-open` and print the same login URL format.

### Appearance · wallpapers

Choose backgrounds separately in **Settings → Desktop → Appearance and wallpaper**.

- **Main window** wallpaper shows through the top bar, settings drawer and embedded session view. The desktop pet is optional.
- **Phone** wallpaper can be set independently and toggled in the phone's connection and appearance sheet.
- **Screensaver wallpaper**: fullscreen background with an adjustable mask (0.1–0.9) for legibility.
- Images are copied into the app data directory (`%APPDATA%/DeepSeek Harness Desktop/wallpapers`) so moving/deleting the original is harmless; png/jpg/jpeg/gif/webp/bmp supported.

### Phone remote control (PWA)

1. Open **Settings → Desktop → Mobile access (PWA)** and enable the LAN gateway. The default port is `3082`. Use the address and access period shown on the desktop.
2. Connect both devices to the same trusted Wi-Fi. Scan the QR code with your phone camera, or open the gateway in a browser and enter the token. Devices that supply an ID are registered on first connection.
3. Search sessions or start a conversation in an existing workspace, a preset root or the default directory. The model button beside the composer only changes the current session. Queue or steer a message, stop generation, and use the session menu to archive or export Markdown.
4. Tap the connection status for theme, wallpaper and connection settings. After a network drop the app reconnects, syncs the conversation and restores pending questions and approvals. See the [phone guide](docs/PWA.md).

**Keep the token and QR code private.** Access defaults to two hours. The desktop can pause all connections, restrict devices, pause on lock or rotate the token. Devices report their own identifiers, so rotate the token if it may have leaked. Keep the gateway off the public internet.

## QQ Bot Remote Control (optional)

First, on the [QQ Open Platform](https://q.qq.com) **disable the bot's "allow being added as a friend"** — only you can then add it as a friend or pull it into a group. This is the only access control available to individual (non-enterprise) accounts. Then, in **Settings → Desktop → QQ bot**, fill in the AppID/AppSecret (empty = disabled); enabling it for the first time asks you to confirm that platform-side step. An **allowed-user openid allowlist** is optional (empty = unrestricted — openid identification requires an enterprise account, so individual accounts cannot obtain their own openid; send the bot a message and the rejected openid shows up in the status panel). You can also set a **default workspace/directory** (used when a task command does not specify one). Private-chat the bot; sending anything unrecognized replies with the full command set and examples:

| Command | Description | Example |
|---|---|---|
| `状态` / `会话` / `工作区` / `模型` | Status / sessions / workspaces / models | `状态` |
| `任务 <description>` | Run a task in the default workspace | `任务 分析这个仓库的架构` |
| `任务 @<workspace> <description>` | Run in a specific workspace | `任务 @qqbot 修复登录 bug` |
| `任务 目录:<path> <description>` | Run in a specific directory (workspaces/preset roots only) | `任务 目录:D:/work 写一个脚本` |
| `进入` | **Pure chat**: no workspace bound, friend mode | `进入` |
| `进入 <workspace/dir>` | Chat inside that workspace (assistant mode) | `进入 qqbot`、`进入 D:/work` |
| *(chat mode)* | Just send messages, no prefix needed; the agent's reply is **pushed back automatically**, no "sent" noise; `退出` ends it | `帮我看看项目里的 TODO` → 💬 reply → `退出` |
| `进展 <sessionId>` | Live task progress (status / tool stats / latest output) | `进展 session-xxxxxxxx` |
| `停止 <sessionId>` / `打开 <sessionId>` | Stop a task / view session content | `停止 session-xxxxxxxx` |
| `允许` / `拒绝` | **Approval replies**: allow/reject a pending permission request (add a session id when several are pending) | `允许`、`拒绝 session-xxxxxxxx` |
| `选 <number>` | **Question replies**: answer an agent question (multi-select `选 1 3`, custom `选 自定义:…`, batch `#2 选 1`) | `选 2` |
| `定时 <duration> <task>` | **Scheduled tasks**: once (`10分钟`/`5m`/`2小时`/`1天`) or daily (`每天9:00`) | `定时 10分钟 检查更新` |
| `定时列表` / `取消定时 <index>` | List / cancel scheduled tasks | `取消定时 2` |
| `目录 <path>` / `文件 <path>` | Browse workspace dirs / view text files (allowlisted) | `目录 D:/work`、`文件 D:/work/README.md` |
| `导出 <sessionId>` | Export a session to Markdown (saved under the desktop `exports/` dir) | `导出 session-xxxxxxxx` |
| `用量` | Today's usage stats (sessions/turns/tokens) | `用量` |
| `角色 <setting>` | **Role-play**: set a character for chat mode (pure chat only); `角色 无` clears it | `角色 你是温柔的英语老师` |
| *(send an image in DM)* | **Image understanding**: in chat mode, send an image and the agent analyzes it | send a screenshot → `看看这张图有什么问题` |

**Buttons**: after a task starts, inline buttons appear — ⏹ Stop / 📋 Progress / 📖 Open; approvals carry ✅ Allow / ❌ Deny; single-choice questions carry option buttons — tap to act/answer, almost no typing needed.

**Mode prompts**: `任务 xxx` commands run the agent as a **professional assistant**; chat mode speaks like a **friend**. Both prompts are customizable in the desktop app (**Settings → Desktop → QQ bot**); leave blank to disable injection. **Role-play**: `角色 <setting>` adds a character to chat mode (e.g. "你是温柔的英语老师"), `角色 无` clears it; a default character can also be preset in the desktop app.

**Image understanding**: in chat mode, just send an image in a DM and the agent analyzes it — no extra configuration needed.

**Chat visibility**: QQ/Telegram chat sessions are pinned at the top of the phone PWA sidebar under "🤖 机器人对话" — open it to see the full conversation and follow it live (streaming).

Typical flow: `工作区` to list → `进入 qqbot` → chat freely → `退出`.

Built on [@tencent-connect/qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs) (WebSocket gateway); protocol references: [QQ Open Platform API v2](https://bot.q.qq.com/wiki/develop/api-v2/) and the [Agent QQBot guide](https://bot.q.qq.com/wiki/agent-qqbot/). QQ official bots are mainly **passive-reply**, but within 48h of a user interaction they support **proactive push**; long replies are split automatically. When the agent needs **approval or an answer, a notification is pushed immediately** (QQ within the interaction window, and Telegram), and if the push fails, pending items are still appended to the next reply as a reminder. The phone PWA shows approval/question cards inline so you can allow/deny or answer in one tap. Both channels can enable **default chat mode**, so non-command messages go straight into pure chat without `进入` first.

## Development

```sh
npm run build    # tsc compiles main/preload/renderer/remote into dist/, then esbuild bundles the PWA and copies static assets
npm start        # build + electron .

npm test         # offline test suite (no harness needed): command parsing, RPC protocol, approval flow, task queue, SQLite, gateway disconnect
npm run lint     # ESLint (flat config, type-aware rules)
npm run smoke             # real Harness with a local model fixture
npm run test:settings     # isolated Electron and the official settings UI
node scripts/check-ui.mjs # isolated Electron, real gateway and sample phone sessions
node scripts/check-ui.mjs --live # real rc.4 with phone UI and local model fixture

npm run pack          # package installer + portable zip into release/
npm run pack:zip      # portable zip only
npm run pack:portable # single-file portable exe only
```

Type checking is split across three configs (main / renderer / PWA); `tsconfig.scripts.json` additionally runs a `checkJs` pass over `scripts/*.mjs`. CI runs on push and PR: three type checks + the scripts checkJs pass + build + ESLint + `npm test`.

> The scripts checkJs pass only fails on errors under `scripts/`: those `.mjs` files `require` the compiled `dist/` output, and `dist/` is tsc's lossy emit (type assertions are erased), so `checkJs` findings there say nothing about the source — which the three configs above already cover in full. CI filters that noise out explicitly.

Debug switches:

- `--remote-debugging-port=9222` enables CDP; inspect pages with `node scripts/cdp-eval.mjs '<expr>'`.
- `--ss-debug` keeps the screensaver window open (disables idle-exit) for debugging.
- `node scripts/mux-test.mjs <baseUrl>` end-to-end pipeline test (consumes a few model calls).

### Structure

```
src/main/          main process
  index.ts         entry (single-instance lock, /s screensaver arg, event hub, startup orchestration)
  config.ts        config read/write and legacy-config migration (userData/config.json)
  ipc.ts           IPC handler registration
  harness.ts       process launch, URL parsing, readiness and restart
  client.ts        HTTP RPC client (POST /api/<method> + mux event stream)
  rpc-protocol.ts  pinned RPC method and argument mapping
  remote-mux.ts    WebSocket subscriptions and interaction responses
  gateway.ts       LAN gateway (Bearer token, device pause/blacklist, RPC & file allowlists, SSE)
  tls-cert.ts      self-signed X.509 generation (pure node:crypto, for the PWA offline shell)
  remote-commands.ts  remote command processor (shared by QQ/TG/PWA: tasks, approvals, questions, sessions, schedules)
  remote-util.ts   pure helpers for the above (unit-testable)
  qq-bot.ts        QQ adapter (gate, button identity, push, diagnostics)
  qq-commands.ts   QQ command parser (pure functions, unit-testable)
  qq-onboard.ts    QQ scan-to-bind flow
  telegram-bot.ts  Telegram adapter
  models.ts        model catalog and default-model switching
  settings-bundle.ts   web plugin installation and launch arguments
  settings-bridge.ts   restricted bridge for the embedded web client
  screensaver.ts   screensaver (idle detection, fullscreen window, system registration)
  appearance.ts    per-surface wallpapers and the beads pixel filter
  db.ts            SQLite local storage (activity/audit/task queue, legacy JSON migration)
  event-hub.ts     mux event broadcast
  notifications.ts tiered notifications and quiet hours
  updater.ts       version check
  diagnostics.ts   diagnostics collection
  tray.ts / windows.ts  system tray and window management
src/preload.ts     preload (IPC bridge; the renderer never touches Electron directly)
src/renderer/      renderer (classic scripts, no bundler)
  index.html       main window with a compact top bar, webview and settings drawer
  main.ts          main-window logic
  screensaver.html fullscreen screensaver (wallpaper + clock)
src/remote/        phone PWA (served by the gateway)
  index.html app.css  responsive glass interface
  app.ts pairing.ts   session navigation and pairing
  sessions.ts list.ts workspace groups, search and new conversations
  chat.ts requests.ts streaming messages and inline requests
  api.ts events.ts    gateway requests and SSE reconnection
  sw.js               public shell cache
  manifest.webmanifest + icons
scripts/           build, smoke, e2e and offline test scripts
```

### Harness wire protocol

The desktop targets `@deepseek-ai/dsh@0.3.0-rc.4`. A login token is exchanged for a cookie used in HTTP RPCs and the WebSocket handshake. History comes from `session/events`. Live updates use `session/follow` over `/api/remote.mux`. See the [Harness 0.3 contract](docs/HARNESS-0.3-CONTRACT.md) for parameters, frames, and the isolated test.

## Known Limitations

- Phone drafts are held in memory for the current connection. Disconnecting, closing or refreshing the page discards them.
- The screensaver is purely visual (wallpaper + clock) and carries no interaction; watch what the agent is doing in the main Web UI or on the phone PWA.
- System screensaver registration is Windows-only (registry-based; original settings are backed up before registering and restored on unregister); macOS/Linux use the built-in idle-detection mode instead.
- The screensaver window follows system screensaver behavior (no auto-wake from sleep).
- The PWA offline shell needs HTTPS plus a one-time certificate trust; changing network or adapter changes the LAN IP and requires trusting the new certificate.

## Credits

| Project | Contribution | License |
|---|---|---|
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) | Core agent runtime and Web UI; this desktop app implements its HTTP RPC protocol directly | MIT |
| [tencent-connect/qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs) | QQ Open Platform bot SDK (WebSocket gateway, messages) for the QQ channel | MIT |
| [tencent-connect](https://github.com/tencent-connect) org repos (bot-docs, botpy, …) | QQ Open Platform API and interaction docs | Their own licenses |
| [node-qrcode](https://github.com/soldair/node-qrcode) | QR code generation for phone pairing | MIT |
| [Electron](https://github.com/electron/electron) | Desktop application framework | MIT |
| [electron-builder](https://github.com/electron-userland/electron-builder) | Application packaging | MIT |

Thanks to the DeepSeek Harness community and everyone who provided feedback during testing. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full third-party component and license list (including transitive dependencies); a copy ships inside every release package.

### Acknowledgements

This project stands on the shoulders of many excellent open-source projects. Special thanks to:

| Project | Contribution |
|---|---|
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) | The core agent engine and the HTTP RPC / event-stream protocol that the desktop app, phone PWA and bot channels are all built on |
| [tencent-connect/qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs) | QQ Open Platform bot Node SDK: WebSocket gateway, messaging, proactive push (48h window) and inline-keyboard approval buttons |
| [tencent-connect/qqbot-agent-sdk](https://github.com/tencent-connect/qqbot-agent-sdk) | Reference implementation of scan-to-configure onboarding (`create_bind_task` / AES-GCM credential decryption) and approval inline keyboards |
| [tencent-connect/dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) | The official QQ×DSH plugin: design reference for command sets, session mapping and event presentation |
| [Electron](https://github.com/electron/electron) & [electron-builder](https://github.com/electron-userland/electron-builder) | Desktop shell and packaging |
| [node-qrcode](https://github.com/soldair/node-qrcode) | QR generation for phone pairing and QQ scan login |

QQ bot protocol details follow the [QQ Open Platform API v2](https://bot.q.qq.com/wiki/develop/api-v2/) and the [Agent QQBot guide](https://bot.q.qq.com/wiki/agent-qqbot/).

If you maintain any of these projects — thank you for making this possible 🙏

## Support

Found it useful? Join the beta group for feedback and feature requests, or buy the author a coffee ☕

| Beta group (QQ) | WeChat reward |
|---|---|
| ![QQ group](assets/support/qq-group.jpg) | ![WeChat reward](assets/support/wechat-reward.jpg) |

Inside the group you can try the [QQ bot](docs/USAGE.md) directly — remote control, approvals and proactive reports. If this project is useful to you, a ⭐ on GitHub helps others find it.
