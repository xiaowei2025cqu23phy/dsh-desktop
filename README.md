# DeepSeek Harness Desktop

简体中文 · [English](README.en.md)　|　[下载 Windows x64 版](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases) · [更新记录](CHANGELOG.md)

## 这是什么

**这是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Windows 桌面客户端，主窗口就是官方 Harness Web UI。**

桌面端会替你启动本机服务。选一个项目文件夹，就能请 AI 解释代码、整理文档或修改文件。需要你回答问题或审批操作时，Windows 会发来通知。离开书桌，也能用同一局域网里的手机接着聊。

<p align="center">
  <a href="docs/screenshots/desktop-settings.png"><img src="docs/screenshots/desktop-settings.png" width="76%" alt="Harness 官方设置中的桌面端分区，与模型、Agent 预设等并列"></a>
  <a href="docs/screenshots/pwa-chat.png"><img src="docs/screenshots/pwa-chat.png" width="21%" alt="手机会话显示夜间阅读配色和可复制的 CSS 代码"></a>
</p>

工作区、文件、会话、审批和实验性插件都在官方界面里使用。桌面端把壁纸、屏保、通知、手机访问、机器人和服务管理集中在 **设置 → 桌面端**。

## 目录

[下载与安装](#下载与安装) · [快速开始](#快速开始) · [功能亮点](#功能亮点) · [手机访问](#用手机继续同一段对话) · [功能说明](#功能说明) · [隐私说明](#隐私说明)

[开发](#开发) · [与 Harness 的通信](#与-harness-的通信) · [已知限制](#已知限制) · [许可证](#许可证) · [参考与致谢](#参考与致谢) · [支持与联系](#支持与联系)

## 下载与安装

桌面端 **0.7.2** 面向 **Windows x64**，固定使用 Harness **0.3.0-rc.4**。

### 先准备 Node.js

安装版和 ZIP 版都自带 Electron，无需另装数据库。两者默认都用系统里的 `npx` 启动 Harness，请先安装 [Node.js](https://nodejs.org/zh-cn/download)（含 npm 和 npx）。

Harness 声明的版本范围是 `^24.22.3 || >=26.13.1`。可以选 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。装好后，新开一个 PowerShell 窗口，确认两条命令都能输出版本号。

```powershell
node --version
npx --version
```

> 需要留一套断网可启动的 Windows x64 环境时，见[自用恢复卡](docs/RECOVERY.md)。可封存桌面 ZIP、Node 26.13.1、rc.4 完整依赖、版本及校验清单。

### 选择安装包

从 [0.7.2 发布页](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/tag/v0.7.2) 选择一个安装包，或直接点击下面的文件名下载。

- **安装版（推荐）** [DeepSeek-Harness-Desktop-Setup-0.7.2.exe](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/download/v0.7.2/DeepSeek-Harness-Desktop-Setup-0.7.2.exe)<br>
  双击安装，可选安装目录。安装程序会创建桌面和开始菜单快捷方式。
- **免安装版** [DeepSeek.Harness.Desktop-0.7.2-win.zip](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases/download/v0.7.2/DeepSeek.Harness.Desktop-0.7.2-win.zip)<br>
  完整解压后运行 `DeepSeek Harness Desktop.exe`。

首次启动时，`npx` 会按需下载固定版本的 Harness，可能需要几分钟。无需手动安装 `dsh` 或提前启动服务。想从源码运行，请看[开发](#开发)。

## 快速开始

1. **配置模型。** 打开应用，等[主窗口](docs/screenshots/desktop.png)载入。点击顶栏「配置模型」，或进入官方 **设置 → 模型**，配置供应商和 API Key。已有可用模型可以跳过这一步。
2. **选好默认模型。** 顶栏「默认模型」决定新会话用哪个模型。要为某个会话单独换模型，在该会话里切换即可。
3. **发出第一条消息。** 点击「新会话」，选一个文件夹作为工作区，试着问「给夜间阅读页选一组柔和的深色配色，分别给出背景、正文和链接的颜色。」看到回复逐步出现，说明模型已经连通。

手机访问和机器人默认关闭，需要时再打开。更多操作见[中英双语实操指南](docs/USAGE.md)。

> **启动卡住了？** 点击「服务设置」，或按住 Shift 点击顶栏「设置」，进入 **服务 → Harness 服务 → 查看运行日志**。检查 Node.js、npx 和网络后，在同一面板点击「重启服务」。

## 功能亮点

### 官方设置里的桌面端

点击顶栏「设置」，就能直达 Harness 官方设置对话框里的 **桌面端 / Desktop** 分区。它与「模型」「Agent 预设」等官方项目并列。随应用加载的插件提供以下 12 个入口，无需单独安装。

| 分组 | 入口 |
| --- | --- |
| 个性化与提醒 | 外观与壁纸、屏保、通知与勿扰、用量预算 |
| 远程访问与机器人 | 手机访问 (PWA)、QQ 机器人、Telegram 机器人、Webhook 命令端点 |
| 服务与维护 | Harness 服务、配置备份与恢复、诊断与支持、软件更新 |

**空闲屏保、桌面通知、启动时自动检查更新**可以直接开关。点击任一行打开详细面板，点「返回」或按 Esc 回到原处。

这个分区只在桌面端的内嵌页面显示。网页尚未就绪或插件不可用时，顶栏「设置」会打开本地设置抽屉。按住 Shift 点击「设置」也能随时直达抽屉。详见[桌面端设置插件](docs/DESKTOP-SETTINGS.md)。

### 用手机继续同一段对话

手机端是一个可以直接在浏览器里打开的网页应用（PWA）。Harness 仍在电脑上运行，手机上无需再填模型密钥。

1. 电脑和手机接入同一可信局域网。在电脑的 **设置 → 桌面端 → 手机访问 (PWA)** 启用局域网远程访问。
2. 用手机相机扫描面板里的二维码，确认是否记住后点击「连接」。也可以在手机浏览器打开面板显示的局域网地址，填入访问令牌。
3. 按工作区或标题找到刚才的会话，接着问「把这组配色写成 CSS 变量。」不用再把颜色复制到手机上。

<p align="center">
  <a href="docs/screenshots/pwa-connect.png"><img src="docs/screenshots/pwa-connect.png" width="26%" alt="手机连接页，可扫码或手动输入电脑地址和令牌"></a>
  <a href="docs/screenshots/pwa-sessions.png"><img src="docs/screenshots/pwa-sessions.png" width="26%" alt="手机会话列表，按工作区分组，支持搜索并显示生成状态"></a>
</p>

- **跟进回复。** 实时阅读 Markdown，复制代码块。回复生成时，直接发送的消息会排到下一轮。想补充当前要求，点「插入」即可，也可以随时停止生成。
- **处理提问和审批。** 直接在聊天卡片里回答问题。审批时先核对工具和操作原因，再选「允许一次」或「拒绝」。信息不足时，请回电脑核实。
- **管理会话。** 点「新对话」可选择工作区或预设目录。输入框左下角的模型按钮只影响当前会话。右上角「…」可以导出 Markdown、归档或恢复会话。
- **换个配色。** 点连接状态打开「连接与外观」，可以在**极光、潮汐、晚霞**三种玻璃渐变主题间切换，也能叠加电脑上设置的手机壁纸。

手机网关默认通过 HTTP 在 `3082` 端口提供服务，启用两小时后自动关闭。实际地址和有效期以面板为准。短暂断网后会自动重连，重新载入会话和仍待处理的请求。HTTPS 设置和配对帮助见[手机使用指南](docs/PWA.md)。

> **请保管好二维码、配对链接和访问令牌。** 持有有效令牌的人可以通过网关发起任务、处理审批。只在可信局域网内使用，不要暴露到公网。怀疑令牌泄露时，点击「重新生成并断开旧设备」。

## 功能说明

### 通知与勿扰

审批、提问、任务完成、任务失败和版本更新都有独立的通知开关。设置勿扰时段后，可以勾选「审批和失败可绕过勿扰」。想收到机器人任务的完成或失败汇报，还要在对应机器人面板开启「主动汇报」。

关闭主窗口后，应用继续在系统托盘运行。右键托盘图标可重新打开窗口、暂停或恢复手机访问、启动屏保、设置开机自启，或选择「退出」结束应用。

### 壁纸与屏保

在 **外观与壁纸** 里为主窗口、手机和屏保分别选图。可以套用内置壁纸包，也可以导入自己的图片，在本机裁剪、调位置或加上拼豆像素效果。

点击顶栏「AI 屏保」立即全屏显示壁纸和时钟。屏保本身不会发起任务或调用模型。点击、按键、滚轮或触摸都能退出，轻微移动鼠标不会打断显示。

要让它自动出现，在 **屏保** 里打开空闲检测，默认等待 5 分钟。也可注册为 Windows 系统屏保，注册前会备份原设置，取消注册时恢复。

### 机器人与 Webhook

QQ 和 Telegram 机器人在电脑上运行，不需要开启手机网关。配置后先私聊发送 `状态` 检查连接，再发 `工作区` 查看列表。假如工作区名为 `demo`，可以试试 `任务 @demo 概括 README 里的安装步骤`。

| 通道 | 接入与权限 |
| --- | --- |
| QQ 机器人 | 先在 QQ 开放平台关闭「允许被添加为好友」，再填入 AppID 和 AppSecret，首次启用时确认平台设置。openid 白名单留空表示不限制用户。群聊只聊天，不执行指令或查询。 |
| Telegram 机器人 | 填入 BotFather 签发的 Token，点击「绑定我的 ID」或填写允许的用户 ID。只响应名单内的私聊，名单为空时锁定，忽略群消息。 |
| Webhook | 与手机共用网关和令牌。启用网关后，向 `/api/command` 发送 POST 请求，用 `Authorization: Bearer <令牌>` 鉴权，请求体为 `{"text":"状态"}`。 |

机器人私聊可以回答提问、处理低风险审批。遇到标为高风险的操作，请回电脑打开对应会话确认。完整指令和接入示例见[机器人指南](docs/QQ-BOT.md)与 [Webhook 接入指南](docs/INTEGRATIONS.md)。

### 用量预算

可以按天或按月设置预算（单位为元），并按需调整费用倍率。限额为 `0` 表示不限。设置限额后，桌面端在每轮结束时估算费用，达到 80% 时提醒。预算提醒沿用「任务失败」的通知设置。

超限时可以只提醒，也可以阻止新的任务启动。后者适用于机器人或 Webhook 提交的任务，以及桌面端的排队任务和定时任务。

桌面端按会话合并已读历史和实时用量。每轮最多回读 12 个会话，每个会话最近 20 条消息。历史被截断、读取失败或缺少可去重的序号时，会标注「部分统计」。重启后需要重新回读历史。

### 服务与维护

- **Harness 服务** 默认随应用启动，由系统分配端口，进程意外退出时会自动重启。这里可以调整工作目录和 `DSH_HOME`，查看运行日志或手动重启。
- **配置备份与恢复** 可分享偏好仅含窗口尺寸、遮罩、空闲屏保、通知和更新偏好。普通导入也只读取这些字段。本机备份另含路径、启动命令、任务和会话标识，请勿分享。旧配置中的工作区记忆会在读取时丢弃，下一次保存时从配置中清除。只对自己可信的文件选择「恢复本机备份」，其中的命令和定时任务可能执行。两种导入都保留当前凭据、访问授权和系统屏保备份。网关令牌、QQ AppSecret 和 Telegram Token 不写入手动备份。会话和壁纸文件需另行备份。
- **诊断与支持** 可以查看外部 Node 版本、启动方式、实际数据目录和设置插件降级原因，并导出脱敏报告。分享前请再检查主机名、路径、网络地址和日志内容。
- **软件更新** 可在启动时或手动检查 GitHub Releases。发现新版后，点击「打开下载页」自行下载安装。

## 隐私说明

- 发布包不含个人配置、个人壁纸、密钥、令牌、会话或日志。安装版和免安装版都将桌面配置、壁纸和日志保存在 `%APPDATA%\DeepSeek Harness Desktop`。卸载安装版会保留这些数据。
- Harness 在本机管理会话和模型配置，默认数据目录为 `~/.dsh`，可通过 `DSH_HOME` 指定。发给模型供应商、配对设备或机器人的内容会经相应通道传输。
- 新设备默认仅本次连接。勾选「在此设备上记住连接」后，浏览器会在本地保存地址和令牌，下次自动连接。可在「连接与外观」中清除。

## 开发

### 从源码启动

在 Windows x64 上准备好 Node.js 和 npm。桌面项目自身声明 Node.js `>=22.13.0`，要运行 Harness，请使用[上面的版本范围](#先准备-nodejs)。

```powershell
git clone https://github.com/xiaowei2025cqu23phy/dsh-desktop.git
Set-Location dsh-desktop
npm install
npm start
```

`npm start` 会先构建再启动 Electron。开发版桌面配置位于 `%APPDATA%\DeepSeek Harness Desktop-dev`。如需同时隔离 Harness 数据，请在运行 `npm start` 前设置独立的 `DSH_HOME`。

### 构建与验证

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 用 TypeScript 编译主进程、预加载脚本、渲染进程和手机端，用 esbuild 打包 PWA，将静态资源复制到 `dist/` |
| `npm run verify` | 依次运行三套类型检查、`scripts/` 的 checkJs、构建、ESLint 和 `npm test` |
| `npm test` | 使用构建产物运行离线测试套件，覆盖指令、协议、设置、审批、存储、预算、网关和 PWA 等。没有打包产物时跳过打包检查 |
| `npm run lint` | 单独运行 ESLint |
| `npm run smoke` | 在临时 `DSH_HOME` 中用真实 Harness 和本地模拟模型验证协议 |
| `npm run test:settings` | 在隔离的 Electron 中检查官方设置、12 个面板、开关同步和回退行为 |
| `npm run pack` | 构建 Windows 安装包和 ZIP，输出到 `release/`。可用 `npm run pack:zip` 或 `npm run pack:portable` 单独生成 ZIP 或单文件 EXE |

单独运行测试前先执行 `npm run build`。验证手机界面可运行 `node scripts/check-ui.mjs`，默认使用模拟会话，加 `--live` 可联调真实 Harness 和本地模拟模型。

### 项目结构

| 目录 | 内容 |
| --- | --- |
| [src/main/](src/main/) | Electron 主进程，负责服务托管、协议、网关、机器人和系统集成 |
| [src/renderer/](src/renderer/) | 主窗口顶栏、内嵌 Web UI 容器、本地设置抽屉和屏保 |
| [src/remote/](src/remote/) | 手机 PWA 的配对、会话、消息流、交互卡片和离线界面 |
| [plugins/](plugins/) | 将「桌面端」分区接入官方设置的客户端插件 |
| [scripts/](scripts/) | 构建与资源复制、离线测试、协议和界面联调、打包检查脚本 |

### 与 Harness 的通信

桌面端只托管一个实例。默认启动命令固定了 Harness 版本。

```powershell
npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open
```

启动主窗口时，桌面端会按需在 `web` 后插入 `--patch` 参数，为本次进程加载设置插件。系统分配端口，桌面端只从该子进程的启动输出读取回环地址和登录令牌，不扫描端口，也不接管其他实例。

客户端用登录令牌换取 Cookie，供 `POST /api/<ns>/<method>` 形式的 RPC 和 WebSocket 握手使用。历史消息通过 `session/events` 读取，实时消息通过 `/api/remote.mux` 上的 `session/follow` 订阅。详见 [Harness 0.3 契约](docs/HARNESS-0.3-CONTRACT.md)与[兼容性说明](docs/COMPATIBILITY.md)。

## 已知限制

- **手机需要电脑在线。** 锁屏或睡眠默认会暂停网关，解锁后请从托盘或手机访问面板手动恢复。Webhook 也会一起暂停。
- **离线只能打开界面。** 缓存 PWA 外壳需要浏览器信任的 HTTPS 连接。离线无法发送消息或审批。未发送的草稿只保留在当前连接中，主动断开、刷新或关闭页面后会清除。
- **预算是估算值。** 历史回读数量有限，统计失败时任务仍可启动。超限保护不会中止进行中的任务，也不会阻止直接在官方 Web UI 或手机会话里发送消息。实际费用以供应商账单为准。

## 许可证

本项目原创代码采用[自定义许可协议](LICENSE)，允许为非商业目的自由使用、复制、修改、合并、发布和分发。[英文译文](LICENSE.en.md)仅供参考，以中文版为准。

- **商用限制。** 本软件及其衍生作品默认不得商用。按协议第 4 条，DeepSeek 官方、作者和有关项目贡献者可商用，其他个人或组织须取得作者明确的书面商业许可。
- **必须开源。** 衍生作品须沿用本协议，并在公开渠道发布修改后的源代码，使其与原项目的源代码同样易于获取。
- **更宽松授权。** 作者可书面授予特定个人或组织更宽松的条款，包括商业使用许可，授权范围以书面内容为准。

再分发本软件或衍生作品时，须保留协议全文、版权声明和[参考与致谢](#参考与致谢)所列项目的版权与许可声明。第三方组件各自遵循原许可证。发布包的 `resources/` 目录随附 `LICENSE` 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 参考与致谢

感谢以下项目的维护者，也感谢参与试用、报告问题和改进文档的用户。

| 项目 | 用途 | 版权与许可 |
| --- | --- | --- |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 智能体运行时、官方 Web UI 和通信协议 | © 2025–2026 DeepSeek AI · MIT |
| [qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs) | QQ 机器人消息收发 | © Tencent · MIT |
| [qqbot-agent-sdk](https://github.com/tencent-connect/qqbot-agent-sdk) 与 [dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) | 扫码绑定、交互和指令设计参考 | © Tencent · MIT |
| [Electron](https://github.com/electron/electron) 与 [electron-builder](https://github.com/electron-userland/electron-builder) | 桌面运行时和打包 | © 各项目贡献者 · MIT |
| [node-qrcode](https://github.com/soldair/node-qrcode) | 手机配对和 QQ 登录二维码 | © 2011 Ryan Day · MIT |
| [ws](https://github.com/websockets/ws) | Harness 和 QQ 的 WebSocket 连接 | MIT，版权见[第三方声明](THIRD_PARTY_NOTICES.md) |

## 支持与联系

遇到问题，欢迎在 [GitHub Issues](https://github.com/xiaowei2025cqu23phy/dsh-desktop/issues) 描述复现步骤，附上桌面端和 Node.js 版本。请先遮住截图里的密钥、令牌和二维码。

[加入 QQ 内测交流群](assets/support/qq-group.jpg) · [微信赞赏](assets/support/wechat-reward.jpg)
