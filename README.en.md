# DeepSeek Harness Desktop

English · [简体中文](README.md)　|　[Download for Windows x64](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases) · [Changelog](CHANGELOG.md)

## What it is

**DeepSeek Harness Desktop is a Windows client built around the official [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web UI.**

The app starts Harness for you. Open a project folder and ask the AI to explain code, organize documentation or edit files. Windows notifies you when Harness needs an answer or approval. Away from your desk, you can pick up the same conversation on your phone over the local network.

<p align="center">
  <a href="docs/screenshots/desktop-settings.png"><img src="docs/screenshots/desktop-settings.png" width="76%" alt="Desktop alongside Models and Agent presets in the official Harness settings dialog"></a>
  <a href="docs/screenshots/pwa-chat.png"><img src="docs/screenshots/pwa-chat.png" width="21%" alt="A phone conversation showing a night reading palette and a CSS snippet with a copy button"></a>
</p>

The main window is the official Harness Web UI. Use it for workspaces, files, sessions, approvals and experimental plugins. Open **Settings → Desktop** for wallpaper, the screensaver, notifications, phone access, bots and service controls.

## Contents

[Download and install](#download-and-install) · [Quick start](#quick-start) · [Highlights](#highlights) · [Phone access](#continue-on-your-phone) · [Features](#features) · [Privacy](#privacy)

[Development](#development) · [Harness protocol](#harness-protocol) · [Known limitations](#known-limitations) · [License](#license) · [Credits](#credits) · [Support](#support)

## Download and install

Desktop **0.7.2** targets **Windows x64** and pins Harness to **0.3.0-rc.4**.

### Install Node.js

Both packages include Electron and its built-in database support. The app starts Harness with your system’s `npx`, so install [Node.js](https://nodejs.org/en/download) with npm and npx first.

Harness declares `^24.22.3 || >=26.13.1`. Choose a 24.x release starting at 24.22.3, or use 26.13.1 or later. Open a new PowerShell window and check that both commands print a version number.

```powershell
node --version
npx --version
```

> See the [Windows x64 recovery guide (Chinese)](docs/RECOVERY.md) to archive the desktop ZIP, Node 26.13.1, rc.4 dependencies, a version manifest and checksums for offline startup.

### Choose a package

Choose a package from the [0.7.2 release page](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/tag/v0.7.2) or click a filename to download it directly.

- **Installer (recommended)** [DeepSeek-Harness-Desktop-Setup-0.7.2.exe](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/download/v0.7.2/DeepSeek-Harness-Desktop-Setup-0.7.2.exe)<br>
  Run the installer and choose a folder. It creates desktop and Start menu shortcuts.
- **ZIP** [DeepSeek.Harness.Desktop-0.7.2-win.zip](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/download/v0.7.2/DeepSeek.Harness.Desktop-0.7.2-win.zip)<br>
  Extract the entire archive and run `DeepSeek Harness Desktop.exe`.

On first launch, `npx` downloads the pinned version of Harness if needed. This can take a few minutes. There’s no need to install `dsh` or start a server yourself. To run from source, see [Development](#development).

## Quick start

1. **Set up a model.** Wait for the [main window](docs/screenshots/desktop.png) to load. Click **配置模型** (Configure model) in the top bar or open **Settings → Models** in Harness. Add your provider and API key. Skip this step if you already have a working model.
2. **Choose a default.** The model picker in the top bar sets the default for new sessions. To switch models for just one conversation, use the picker in that session.
3. **Send your first message.** Start a new session and choose a folder as your workspace. Try asking “Suggest a soft color palette for reading at night. Give me colors for the background, body text and links.” Once the reply starts streaming, you’re ready to go.

Phone access and bots are off by default. You can turn them on later. The [bilingual walkthrough](docs/USAGE.md) covers setup and common tasks.

> **Stuck on startup?** Click **服务设置** (Service settings), or Shift-click **设置** (Settings) in the top bar. In the local drawer, open **服务 → Harness 服务 → 查看运行日志** to see the logs. Check Node.js, npx and network access, then click **重启服务** to restart Harness.

## Highlights

### Desktop controls in Harness settings

Click **设置** (Settings) in the top bar to go straight to **Desktop** in the official Harness settings dialog. Desktop sits alongside Models and Agent presets. A bundled plugin adds 12 controls in three groups.

| Group | Controls |
| --- | --- |
| Personalization and alerts | Appearance and wallpaper, Screensaver, Notifications and quiet hours, Usage budgets |
| Remote access and bots | Mobile access (PWA), QQ bot, Telegram bot, Webhook endpoint |
| Service and maintenance | Harness service, Backup and restore, Diagnostics and support, Software updates |

You can toggle **the idle screensaver, desktop notifications and startup update checks** right here. Click a row for more options. Choose **返回** (Back) or press Esc to return to Harness settings.

The Desktop section appears only in the embedded Web UI. If the page is still loading or the plugin is unavailable, the settings button opens the local drawer. Shift-click it to open the drawer at any time. See the [settings plugin guide](docs/DESKTOP-SETTINGS.md) (in Chinese).

### Continue on your phone

The phone client is a progressive web app (PWA) that opens in your browser. Harness keeps running on your PC, so there’s no need to enter a model API key on your phone.

1. Connect both devices to the same trusted network. On your PC, open **Settings → Desktop → Mobile access (PWA)** and enable LAN access.
2. Scan the QR code with your phone’s camera, choose whether to remember the connection, then tap **连接**. You can also open the LAN address shown in the panel and paste the access token into your mobile browser.
3. Search by workspace or session title. Open the conversation you just started and ask “Can you turn those colors into CSS variables?” Harness already has the context.

<p align="center">
  <a href="docs/screenshots/pwa-connect.png"><img src="docs/screenshots/pwa-connect.png" width="26%" alt="Phone pairing screen with QR scanning and fields for a PC address and token"></a>
  <a href="docs/screenshots/pwa-sessions.png"><img src="docs/screenshots/pwa-sessions.png" width="26%" alt="Searchable sessions grouped by workspace, with one reply in progress"></a>
</p>

- **Follow a reply.** Read streaming Markdown and copy code blocks. While Harness is responding, send a message to queue it for the next turn, tap **插入** to add instructions to the current turn, or stop generation.
- **Answer requests.** Respond to questions directly in the chat. For approvals, review the tool and its reason before choosing **允许一次** (Allow once) or **拒绝** (Reject). If you need more context, check the operation on your PC first.
- **Manage sessions.** Tap **新对话** (New chat) to choose a workspace or preset folder. The model button beside the message box affects only the current session. Use the **…** menu to export Markdown, archive a session or restore it.
- **Pick a theme.** Tap the connection status to open **连接与外观** (Connection and appearance). Choose **Aurora** (极光), **Tide** (潮汐) or **Dusk** (晚霞). Each theme pairs translucent glass panels with a gradient and can show the phone wallpaper you set on your PC.

By default, the gateway uses HTTP on port `3082` and turns off after two hours. Check the panel for the actual address and expiry time. After a brief network drop, the app reconnects and restores the conversation and pending requests. See the [phone guide](docs/PWA.md) (in Chinese) for HTTPS setup and pairing help.

> **Keep your QR code, pairing link and access token private.** Anyone who can reach the gateway with a valid token can start tasks and respond to approvals. Use it only on a trusted LAN and keep it off the public internet. If the token may have leaked, click **重新生成并断开旧设备** to rotate it and disconnect existing devices.

## Features

### Notifications and quiet hours

Turn notifications on or off separately for approvals, questions, completed tasks, failed tasks and software updates. Set quiet hours and decide whether approvals and failures can interrupt them. To receive completion and failure reports for bot tasks, enable **主动汇报** (proactive reports) in that bot’s panel as well.

Closing the main window leaves the app running in the system tray. Right-click its icon to reopen the window, pause or resume phone access, start the screensaver, launch at sign-in or quit the app.

### Wallpapers and screensaver

Under **Appearance and wallpaper**, choose separate backgrounds for the main window, phone and screensaver. Apply a built-in pack or import your own image. You can crop it, adjust its position and apply a pixel bead effect on your PC.

Click **AI 屏保** in the top bar for a full-screen wallpaper and clock. The screensaver itself never starts a task or calls a model. Click, press a key, scroll or tap to dismiss it. Moving the mouse won’t interrupt it.

For automatic activation, enable idle detection under **Screensaver**. The default delay is five minutes. You can also register it as your Windows screensaver. The app saves the previous settings and restores them when you unregister it.

### Bots and webhooks

The QQ and Telegram bots run on your PC independently of the phone gateway. Send `status` in a private chat to check the connection, then `workspaces` to list workspaces. If you have one named `demo`, try `run @demo Summarize the installation steps in the README`.

| Channel | Setup and access |
| --- | --- |
| QQ bot | Disable **允许被添加为好友** (allow friend requests) on the QQ Open Platform. Enter the AppID and AppSecret and confirm the setting on first use. An empty openid list allows anyone who can reach the bot. The bot chats in groups but accepts commands and queries only in private. |
| Telegram bot | Enter the token from BotFather. Click **绑定我的 ID** (Link my ID) or enter an allowed user ID. The bot replies only to listed users in private chats and ignores group messages. An empty list locks the bot. |
| Webhook | Enable the phone gateway. POST `{"text":"status"}` to `/api/command` with the header `Authorization: Bearer <token>`. Use the same address, port and token as the phone app. |

In a private bot chat you can answer questions and handle low-risk approvals. For operations flagged as high risk, open the corresponding session on your PC. See the [bot guide](docs/QQ-BOT.md) (in Chinese) and [webhook examples](docs/INTEGRATIONS.md).

### Usage budgets

Set daily and monthly limits in yuan and adjust the cost multiplier as needed. A limit of `0` means unlimited. With a limit set, the app estimates costs after each turn. It sends an alert at 80% using the task failure notification settings.

At the limit, you can choose to receive a warning or block new tasks from starting. Blocking applies to tasks submitted through bots or webhooks, as well as tasks queued or scheduled by the desktop app.

The app combines recent history and live usage per session. Each check reads up to 20 recent messages in each of up to 12 sessions. Reports flag partial coverage when history is truncated, unavailable or missing sequence numbers needed to identify duplicates. The app reads history again after a restart.

### Service and maintenance

- **Harness service** starts with the app on a port assigned by the OS and restarts after a crash. Change the working directory or `DSH_HOME`, read the logs or restart the service here.
- **Backup and restore** shares only window size, wallpaper mask, idle screensaver, notification and update preferences. Normal imports use the same list. Keep local backups private. They may contain paths, commands, tasks and chat IDs. The app ignores legacy workspace notes when loading settings and removes them from the configuration on the next save. Only restore trusted local backups because commands and scheduled tasks may run. Both imports preserve current credentials, access permissions and system screensaver backups. Manual backups omit the gateway token, QQ AppSecret and Telegram token. Back up sessions and wallpaper files separately.
- **Diagnostics and support** shows the external Node version, launch method, data directory and settings fallback reason in a redacted report. Review hostnames, paths, network addresses and log entries before sharing it.
- **Software updates** checks GitHub Releases at startup or on demand. When an update is available, open the download page to install it yourself.

## Privacy

- Release packages exclude personal settings, wallpapers, keys, tokens, sessions and logs. Both packages store desktop preferences, wallpapers and logs under `%APPDATA%\DeepSeek Harness Desktop`. The uninstaller leaves this folder in place.
- Harness manages sessions and model settings locally under `~/.dsh` by default. Set `DSH_HOME` to use another location. Content you send to model providers, paired devices or bots travels over the corresponding channel.
- New connections are temporary by default. Select **在此设备上记住连接** (Remember this connection) to store the address and token in that browser and reconnect automatically. Clear them under **连接与外观**.

## Development

### Run from source

Use Windows x64 with Node.js and npm. The desktop project declares Node.js `>=22.13.0`. To run Harness, use a version in the [range listed above](#install-nodejs).

```powershell
git clone https://github.com/xiaowei2025cqu23phy/dsh-desktop.git
Set-Location dsh-desktop
npm install
npm start
```

`npm start` builds the app and launches Electron. Development builds store desktop settings in `%APPDATA%\DeepSeek Harness Desktop-dev`. To isolate Harness data as well, set a separate `DSH_HOME` before running `npm start`.

### Build and test

| Command | What it does |
| --- | --- |
| `npm run build` | Compiles the main process, preload scripts, renderer and phone client with TypeScript, bundles the PWA with esbuild and copies static assets into `dist/`. |
| `npm run verify` | Runs three TypeScript checks, checkJs for `scripts/`, the build, ESLint and `npm test`. |
| `npm test` | Runs offline suites covering commands, protocol, settings, approvals, storage, budgets, the gateway and PWA. It skips the packaging check if there’s no packaged build. |
| `npm run lint` | Runs ESLint on its own. |
| `npm run smoke` | Tests the protocol with real Harness, a temporary `DSH_HOME` and a local mock model. |
| `npm run test:settings` | Checks the official settings UI, all 12 panels, toggle synchronization and fallback behavior in an isolated Electron instance. |
| `npm run pack` | Builds the Windows installer and ZIP in `release/`. Use `npm run pack:zip` for the ZIP alone or `npm run pack:portable` for a single portable EXE. |

Run `npm run build` before testing individual components. For the phone UI, `node scripts/check-ui.mjs` uses sample sessions. Add `--live` to test against real Harness and a local mock model.

### Project layout

| Directory | Contents |
| --- | --- |
| [src/main/](src/main/) | Electron main process, service management, protocol, gateway, bots and OS integration |
| [src/renderer/](src/renderer/) | Top bar, embedded Web UI container, local settings drawer and screensaver |
| [src/remote/](src/remote/) | Phone PWA, pairing, sessions, message streams, inline requests and offline shell |
| [plugins/](plugins/) | Client plugin that adds Desktop to the Harness settings dialog |
| [scripts/](scripts/) | Build and asset scripts, offline tests, protocol and UI integration tests, packaging checks |

### Harness protocol

The desktop app manages a single instance. Its default launch command pins the Harness version.

```powershell
npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open
```

To load the settings plugin for the main window, the app inserts `--patch` after `web` for that process only. The OS assigns the port. The app reads the loopback address and login token only from the child process’s startup output. It never scans ports or takes over another instance.

The client exchanges the login token for a cookie used for `POST /api/<ns>/<method>` RPCs and the WebSocket handshake. It reads history via `session/events` and subscribes to `session/follow` over `/api/remote.mux` for live updates. See the [Harness 0.3 contract](docs/HARNESS-0.3-CONTRACT.md) and [compatibility notes](docs/COMPATIBILITY.md) (both in Chinese).

## Known limitations

- **Phone access requires the PC to be online.** Locking the PC or putting it to sleep pauses the gateway by default. Resume access from the tray or Mobile access panel after unlocking. Webhooks pause with it.
- **Only the interface works offline.** Caching the PWA shell requires HTTPS trusted by the browser. Messages and approvals require a connection. Unsent drafts live in memory and disappear when you disconnect, refresh or close the page.
- **Budgets are estimates.** The app reads a limited amount of history and lets tasks start if it can’t calculate usage. Reaching a limit leaves running tasks alone and does not block messages sent directly in the Web UI or phone chat. Check your provider’s bill for actual charges.

## License

The [custom license](LICENSE) lets you freely use, copy, modify, merge, publish and distribute the project’s original code for non-commercial purposes. The [English translation](LICENSE.en.md) is for reference only. In case of conflict, the Chinese original prevails.

- **Commercial use.** The default terms prohibit commercial use of the software and derivative works. Section 4 allows commercial use by DeepSeek AI, the author and contributors to relevant projects, including this project and related upstream projects. Others need the author’s express written permission for commercial use.
- **Source publication required.** If you create a derivative work, keep it under the same license and publish the modified source code through a public channel that makes it as accessible as the original source.
- **Broader permissions.** The author may grant more permissive terms, including commercial use, to specific individuals or organizations. Only the scope expressly authorized in writing applies.

When redistributing the software or a derivative work, retain the full license, the copyright notice and the copyright and license notices for the projects listed in [Credits](#credits). Third-party components retain their own licenses. Release packages include `LICENSE` and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) under `resources/`.

## Credits

Thank you to the maintainers of these projects and everyone who tested the app, reported issues or improved the documentation.

| Project | Role | Copyright and license |
| --- | --- | --- |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | Agent runtime, official Web UI and protocol | © 2025–2026 DeepSeek AI · MIT |
| [qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs) | QQ bot messaging | © Tencent · MIT |
| [qqbot-agent-sdk](https://github.com/tencent-connect/qqbot-agent-sdk) and [dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) | Design references for QR pairing, bot actions and commands | © Tencent · MIT |
| [Electron](https://github.com/electron/electron) and [electron-builder](https://github.com/electron-userland/electron-builder) | Desktop runtime and packaging | © Contributors to each project · MIT |
| [node-qrcode](https://github.com/soldair/node-qrcode) | QR codes for phone pairing and QQ sign-in | © 2011 Ryan Day · MIT |
| [ws](https://github.com/websockets/ws) | WebSocket clients for Harness and QQ | MIT. See [third-party notices](THIRD_PARTY_NOTICES.md) for copyright details. |

## Support

When reporting a problem on [GitHub Issues](https://github.com/xiaowei2025cqu23phy/dsh-desktop/issues), include steps to reproduce it and your desktop app and Node.js versions. Hide any keys, tokens and QR codes in screenshots.

[Join the QQ beta group](assets/support/qq-group.jpg) · [Support the author via WeChat](assets/support/wechat-reward.jpg)
