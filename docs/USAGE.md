# DeepSeek Harness Desktop 实操指南 / Hands-on Guide

> 汉英双语 / Bilingual (中文 · English)

本指南带你从零开始使用 DeepSeek Harness 桌面端:安装、配置、AI 屏保、壁纸、手机远程控制、QQ 机器人。
This guide walks you through the desktop client end to end: installation, configuration, AI screensaver, wallpapers, phone remote control, and the QQ bot.

---

## 1. 安装与启动 / Install & Launch

**中文**

- **安装版(推荐)**:下载 `DeepSeek-Harness-Desktop-Setup-*.exe`,双击安装(可选安装目录),安装完成后自动创建开始菜单与桌面快捷方式。
- 使用**免安装版**时，下载 `DeepSeek.Harness.Desktop-*-win.zip`，完整解压后运行 `DeepSeek Harness Desktop.exe`。
- 要**从源码启动**，克隆仓库后依次执行 `npm install` 和 `npm start`。
- 打包版自带 Electron。所有版本默认通过系统的 `npx` 启动 Harness，请先安装符合 `^24.22.3 || >=26.13.1` 的 Node.js。
- 桌面端自动启动固定版本 `@deepseek-ai/dsh@0.3.0-rc.4`，只连接本次托管进程报告的本机地址和动态端口。桌面端设置插件随应用加载。

**English**

- **Installer (recommended)**: download `DeepSeek-Harness-Desktop-Setup-*.exe` and double-click (optional install directory); Start Menu and desktop shortcuts are created automatically.
- For the **ZIP** package, extract `DeepSeek.Harness.Desktop-*-win.zip` and run `DeepSeek Harness Desktop.exe`.
- To **run from source**, clone the repository, then run `npm install` and `npm start`.
- Packaged builds include Electron. All builds use the system’s `npx` to start Harness by default. Install Node.js in the range `^24.22.3 || >=26.13.1`.
- The app launches `@deepseek-ai/dsh@0.3.0-rc.4` with the bundled desktop settings plugin. It connects only to the loopback address and dynamic port announced by its own process.

---

## 2. 首次配置 / First-time Configuration

**中文**

1. 打开桌面端，等待主窗口载入 Harness。启动失败时点击「服务设置」，或按住 Shift 点击顶栏「设置」，进入「服务 → Harness 服务」检查启动命令，展开「查看运行日志」。
2. 点击顶栏「配置模型」或打开「设置 → 模型」。配置供应商和 API Key 后，在顶栏「默认模型」中选择新会话使用的模型。
3. 点击顶栏「设置」或在会话页进入「设置 → 桌面端」。屏保、桌面通知和启动时检查更新可直接开关。点击一行打开对应面板，点「返回」或按 Esc 回到原页。下文的桌面专属设置均可从这里进入。

**English**

1. Open the app and wait for Harness to load. If startup fails, Shift-click **Settings** and open **Harness service** to check the command and expand the logs.
2. Use the model setup button in the top bar or open **Settings → Models**. Configure the provider and API key, then pick a default model for new sessions in the top bar.
3. Click **Settings** in the top bar or open **Settings → Desktop** in the session view. Toggle the idle screensaver, desktop notifications or startup update checks directly. Click a row for details and return with **Back** or Esc.

---

## 3. 模型管理与切换 / Model Management

**中文**

- 顶栏下拉框通过 `settings/replace` 保存新会话的默认模型，无需重启。
- 在内嵌 Web UI 的「设置 → 模型」管理自定义 OpenAI 兼容网关、目录供应商、密钥和推理参数。已有供应商与密钥无需重新添加。

**English**

- The top-bar dropdown saves the default for new sessions via `settings/replace` immediately.
- Use **Settings → Models** in the embedded Web UI to manage custom OpenAI-compatible gateways, catalog providers, keys and reasoning parameters. Existing providers and keys stay in place.

---

## 4. AI 屏保 / AI Screensaver

**中文**

1. 在「设置 → 桌面端 → 屏保」勾选「启用空闲检测」，设置等待时间（默认 5 分钟）。
2. 点击顶栏「AI 屏保」可立即全屏显示壁纸和时钟。屏保不会启动任务或调用模型。
3. 点击、按键、滚轮或触摸均可退出。移动鼠标不会退出。
4. 可选「注册为系统屏保」。应用会备份 Windows 原有的屏保设置，取消注册时恢复。

**English**

1. In **Settings → Desktop → Screensaver**, enable idle detection and set a delay (five minutes by default).
2. Click **AI 屏保** in the top bar to display a full-screen wallpaper and clock immediately. The screensaver never starts a task or calls a model.
3. Click, press a key, scroll or tap to exit. Moving the mouse leaves the screensaver on.
4. Optionally register it as your Windows screensaver. The app saves your previous settings and restores them when you unregister it.

---

## 5. 壁纸 / Wallpapers

**中文**

「设置 → 桌面端 → 外观与壁纸」可分别设置**主窗口、手机端和屏保壁纸**。

1. 点击「选择图片…」，在裁剪编辑器里拖动选区、调整比例（如 16:9）和显示位置，预览会实时更新。
2. 拖动「遮罩」滑杆(0.1~0.9)控制暗化程度,保证文字可读。
3. 保存后立即生效;主窗口壁纸会穿透到内嵌 Web UI 背景(对话页透出壁纸)。
4. 图片复制到 `%APPDATA%/DeepSeek Harness Desktop/wallpapers`,原图删除不影响。

**English**

**Settings → Desktop → Appearance and wallpaper** lets you set **main-window / phone / screensaver wallpapers** separately.

1. Click “Choose image…”, drag the crop area and adjust the aspect ratio (such as 16:9) and position. The preview updates as you work.
2. Drag the **mask** slider (0.1–0.9) to dim the image so text stays readable.
3. Saved immediately; the main-window wallpaper also shows through the embedded Web UI background (chat pages reveal the wallpaper).
4. Images are copied to `%APPDATA%/DeepSeek Harness Desktop/wallpapers`; deleting the original file has no effect.

---

## 6. 手机远程控制(PWA)/ Phone Remote Control (PWA)

**中文**

1. 在「设置 → 桌面端 → 手机访问 (PWA)」启用网关，检查当前地址、端口和有效期。
2. 手机和电脑连接同一可信 Wi-Fi，使用系统相机扫码，确认是否记住后点「连接」。默认仅本次连接。也可用手机浏览器打开面板显示的地址，再粘贴令牌。请保护好配对链接和二维码。
3. 搜索工作区或会话标题。点击「新对话」可选择现有工作区、预设根目录或默认目录。会话右上角可以导出 Markdown、归档或恢复。
4. 在输入框左下切换模型。生成中可以继续排队发送、插入指令或停止。审批和问题在当前聊天末尾处理。
5. 点击连接状态更换渐变主题、切换手机壁纸或清除连接信息。网络恢复后页面会自动重连。离线外壳及配对注意事项见[手机指南](PWA.md)。

**English**

1. Enable **Settings → Desktop → Mobile access (PWA)**. Check the gateway address, port and access period.
2. On the same trusted Wi-Fi, scan the QR code with your phone camera or open the address and paste the token. Keep the QR code and link private.
3. Search by workspace or title. Choose an existing workspace, preset root or default directory when creating a conversation. Use the session menu to export Markdown, archive or restore.
4. Pick the model beside the composer. While a reply streams, queue another message, steer the current turn or stop generation. Answer requests directly in the chat.
5. Tap the connection status to switch themes, toggle wallpaper or forget the connection. The page reconnects automatically after a network interruption.

---

## 7. QQ 机器人远程控制 / QQ Bot Remote Control

**中文**

**准备**:在 [QQ 开放平台](https://q.qq.com) 注册机器人,获取 AppID / AppSecret(需实名)。也可以直接点设置面板的「**扫码登录**」:用手机 QQ 扫二维码,绑定成功后 AppID/AppSecret 自动填入。扫码绑定走的是开放平台的**企业主体**能力,个人主体可能提示不支持或拿不到 openid——此时直接复制 AppID/AppSecret 手动填入即可,不影响使用。

**配置**:先在 [QQ 开放平台](https://q.qq.com) 关闭机器人的**「允许被添加为好友」**(只有你本人能把它加为好友 / 拉进群,这是个人主体唯一可用的访问控制),再「设置 → 桌面端 → QQ 机器人」→ 勾选「启用」(首次启用会强制确认上一步)→ 填入 AppID / AppSecret → 可填「允许的用户 openid」做第二层收紧(**可选,留空 = 不限制**:QQ 的 openid 识别需企业主体,个人主体拿不到自己的,发一条消息即可在设置页状态里看到被拒的 openid 并填入)→ 可填「默认工作区/目录」(任务未指定时使用)、勾选「**默认对话模式**」(非指令消息直接进入纯对话,无需先发「进入」)→ 状态显示「✓ 已连接 QQ」即就绪。

在私聊中发送 `帮助` 查看机器人指令和示例。

| 指令 | 说明 | 示例 |
|---|---|---|
| `状态` / `会话` / `工作区` / `模型` | 查询类 | `状态` |
| `任务 <描述>` | 默认工作区执行 | `任务 分析这个仓库的架构` |
| `任务 @<工作区名> <描述>` | 指定工作区执行 | `任务 @qqbot 修复登录 bug` |
| `任务 目录:<路径> <描述>` | 指定目录执行(仅限工作区/预设根目录内) | `任务 目录:D:/work 写一个脚本` |
| `进入 <工作区/目录>` | **进入对话模式**(不带参数 = 纯对话,不绑定工作区) | `进入 qqbot` / `进入` |
| *(对话模式)* | 直接发消息连续对话,无需前缀;`退出` 结束 | `帮我看看项目里的 TODO` |
| `进展 <会话id>` | 实时进展(状态/工具统计/最新输出) | `进展 session-xxxxxxxx` |
| `停止 <会话id>` / `打开 <会话id>` | 停止任务 / 查看内容 | `停止 session-xxxxxxxx` |
| `重试 <任务ID或会话ID>` | 仅重试自己失败或已取消的任务。同一会话有多条候选时，按提示指定任务 ID | `重试 session-xxxxxxxx` |
| `允许` / `拒绝` | **审批应答**:agent 请求权限时,允许/拒绝当前操作(多个待审批时带会话 id;高风险写入/删除/执行操作只转桌面端确认,聊天侧「允许」无效) | `允许` / `拒绝 session-xxxxxxxx` |
| `选 <编号>` | **选择题应答**:回答 agent 的提问(多选:`选 1 3`;自定义:`选 自定义:先备份再删`;多题批次:`#2 选 1`) | `选 2` |
| `定时 <时长> <任务>` | **定时任务**:一次性(`10分钟`/`5m`/`2小时`/`1天`)或每天(`每天9:00`) | `定时 10分钟 检查更新` |
| `定时列表` / `取消定时 <编号>` | 查看 / 取消已排定时任务 | `取消定时 2` |
| `目录 <路径>` / `文件 <路径>` | 浏览工作区目录 / 查看文本文件(白名单内) | `目录 D:/work`、`文件 D:/work/README.md` |
| `导出 <会话id>` | 导出会话文本为 Markdown（保存在桌面端 `exports/` 目录，未读全时消息和文件开头均有提示） | `导出 session-xxxxxxxx` |
| `用量` | 今日用量统计(会话数/回合数/Token/**费用估算**,按模型分组)，历史覆盖不全时标注「部分统计」 | `用量` |
| `角色 <设定>` | **角色扮演**:对话模式叠加角色设定(仅纯对话生效);`角色 无` 清除 | `角色 你是温柔的英语老师` |
| *(私聊发图片)* | **图片理解**:对话模式下直接发图片,agent 看图分析 | 发截图 → `看看这张图有什么问题` |

**典型流程**:`工作区` 看列表 → `进入 qqbot` → 连续对话(修改代码、查资料……)→ `退出`。

**说明**:QQ 官方机器人以**被动回复**为主,但与机器人交互后 48 小时内支持**主动推送**(任务完成/失败汇报、审批/提问即时通知;**低风险审批通知带「允许/拒绝」内联按钮**,点一下即可应答,也可回复文字;**高风险写入/删除/执行操作只转桌面端确认**);长回复自动分段;推送失败时待办仍会附加在下次回复末尾提醒。

**English**

**Preparation**: register a bot on the [QQ Open Platform](https://q.qq.com) to get AppID / AppSecret (real-name required).

Before enabling the bot, disable **允许被添加为好友** (allow friend requests) on the QQ Open Platform. In **Settings → Desktop → QQ bot**, enter your AppID and AppSecret, enable the bot and confirm the platform setting. You can specify a default workspace and enable **default chat mode** to send messages without first typing `进入`.

Send `help` in a private chat to see the commands and examples.

| Command | Description | Example |
|---|---|---|
| `状态` / `会话` / `工作区` / `模型` | Status / sessions / workspaces / models | `状态` |
| `任务 <description>` | Run in the default workspace | `任务 分析这个仓库的架构` |
| `任务 @<workspace> <description>` | Run in a specific workspace | `任务 @qqbot 修复登录 bug` |
| `任务 目录:<path> <description>` | Run in a specific directory (workspaces/preset roots only) | `任务 目录:D:/work 写一个脚本` |
| `进入 <workspace/dir>` | **Enter chat mode** (no argument = pure chat, no workspace bound) | `进入 qqbot` / `进入` |
| *(chat mode)* | Chat freely without prefixes; `退出` ends it | `帮我看看项目里的 TODO` |
| `进展 <sessionId>` | Live progress (status / tool stats / latest output) | `进展 session-xxxxxxxx` |
| `停止 <sessionId>` / `打开 <sessionId>` | Stop a task / view content | `停止 session-xxxxxxxx` |
| `允许` / `拒绝` | **Approval replies**: allow/reject the pending permission request (add a session id when several are pending) | `允许` / `拒绝 session-xxxxxxxx` |
| `选 <number>` | **Question replies**: answer an agent question (multi-select: `选 1 3`; custom: `选 自定义:backup first`; multi-question batch: `#2 选 1`) | `选 2` |
| `定时 <duration> <task>` | **Scheduled tasks**: once (`10分钟`/`5m`/`2小时`/`1天`) or daily (`每天9:00`) | `定时 10分钟 检查更新` |
| `定时列表` / `取消定时 <index>` | List / cancel scheduled tasks | `取消定时 2` |
| `目录 <path>` / `文件 <path>` | Browse workspace dirs / view text files (allowlisted) | `目录 D:/work`、`文件 D:/work/README.md` |
| `导出 <sessionId>` | Export chat text as Markdown under `exports/`. Both the reply and file flag partial exports. | `导出 session-xxxxxxxx` |
| `用量` | Today's usage stats (sessions/turns/tokens) | `用量` |
| `角色 <setting>` | **Role-play**: set a character for chat mode (pure chat only); `角色 无` clears it | `角色 你是温柔的英语老师` |
| *(send an image in DM)* | **Image understanding**: in chat mode, send an image and the agent analyzes it | send a screenshot → `看看这张图有什么问题` |

**Typical flow**: `工作区` to list → `进入 qqbot` → chat continuously (fix code, look things up…) → `退出`.

Within the 48-hour interaction window, QQ bots with the required permissions can send task reports, questions and approval requests. You can respond to low-risk approvals in chat. Review high-risk operations on your PC. If a notification fails, pending items appear at the end of the next reply.

---

## 8. 常见问题 / FAQ

**中文**

- **找不到桌面端分区时怎么办？** 按住 Shift 点击顶栏「设置」，到「服务 → Harness 服务」展开「查看运行日志」。修复后可在同一面板重启。
- **模型下拉框为什么为空？** 在官方「设置 → 模型」配置供应商和密钥。顶栏只列出已配置的模型。
- **Q:屏保不自动触发?** A:确认「启用空闲检测」已勾选、空闲分钟数合理;鼠标/键盘活动会重置空闲计时。
- **Q:手机连不上?** A:确认手机与电脑同一 WiFi、网关已启用、端口未被防火墙拦截;重新扫码。
- **Q:QQ 机器人没反应?** A:确认状态为「✓ 已连接」;私聊需先通过平台开通;检查 AppID/AppSecret 是否正确。
- **任务报「Stream ended without finish_reason」怎么办？** 这类 TRANSPORT 错误常见于第三方中转站等待上游模型超时或连接意外中断。普通对话每个会话最多即时重试一次。队列任务首次执行时遇到这个错误，最多即时重试一次。明确失败的队列任务还可能在等待 30 秒、60 秒后分别重试。若仍失败，请按以下顺序排查。
  1. **超时配置(最常见)**:中转站通常有「连接超时/读取超时」两个阈值,请求可能刚打到上游就断。把调用方的 read_timeout 调大(建议 ≥120 秒;OpenAI 官方库可设 `httpx.Timeout(300.0, connect=10.0)`)。
  2. **关闭流式做二分法**:把 `"stream": true` 改为 `false`。若非流式正常而流式报错,基本可确定是中转站到上游的**流式通道不稳定**(网络抖动或网关限制);必须用流式时可切换中转站线路或改用 WebSocket 协议。
  3. **检查 max_tokens 是否过大**:接近模型上限(如 8192)时,中转站的硬性输出截断可能未发完 `finish_reason` 就掐断。先设为 500 测试,正常后逐步调大。
  4. **排查内容安全拦截**:部分中转站接入外部审核,触发风控时上游直接 Reset 连接而不返回标准结束符。把输入改成最简单的 `hi` 对比:若 `hi` 正常而复杂 prompt 报错,则是提示词命中敏感词,需修改提示词或联系中转客服。
  5. **网络层面(惊群效应)**:延迟接近 1 秒(TCP 重传超时)时检查到中转站的延迟/丢包(ping、mtr);延迟 >200ms 可开启中转站「跨境加速」或切换更近节点。
  6. **终极确认**:开启中转站 debug 模式查看原始响应;若返回 `{"error":"upstream timeout"}`,直接联系客服申请提高 Upstream Read Timeout 白名单阈值。
- **重装或换电脑后，壁纸和配置还在吗？** 卸载时会保留本机的 `%APPDATA%\DeepSeek Harness Desktop`。换电脑时需要导出并导入配置，另行复制壁纸并重新选择图片。

**English**

- **Missing the Desktop section?** Shift-click **Settings** in the top bar and expand the logs under **Harness service**. Restart the service from the same panel after fixing the problem.
- **Empty model menu?** Configure a provider and its key in **Settings → Models**. The toolbar lists configured models.
- **Q: The screensaver does not trigger?** A: Make sure "Idle detection" is enabled and the idle minutes are reasonable; mouse/keyboard activity resets the idle timer.
- **Q: The phone cannot connect?** A: Verify the phone and PC are on the same Wi-Fi, the gateway is enabled, and the port is not blocked by a firewall; scan the QR code again.
- **Q: The QQ bot does not respond?** A: Confirm the status shows "✓ Connected"; private chat must be enabled on the platform; double-check AppID/AppSecret.
- **Q: A task fails with "Stream ended without finish_reason" (TRANSPORT error)?** A: Very common with **third-party relay/proxy providers**: the relay timed out waiting for the upstream model, or the upstream connection was cut. The app **auto-retries once** per session; if it still fails, debug in this order:
  1. **Timeout config (most likely)**: relays usually have separate connect/read timeouts — the request may be cut right after reaching upstream. Raise the caller's read_timeout (≥120s; with the official OpenAI lib use `httpx.Timeout(300.0, connect=10.0)`).
  2. **Binary search by disabling streaming**: set `"stream": true` → `false`. If non-streaming works but streaming errors, the relay→upstream **streaming channel** is unstable (jitter or gateway limits); switch relay lines or use WebSocket when streaming is required.
  3. **max_tokens too large**: near the model limit (e.g. 8192), a relay's hard output cap may cut the stream before `finish_reason`. Test with 500 first, then raise gradually.
  4. **Content-safety blocking**: some relays add external review — on a policy hit the upstream resets the connection without a normal terminator. Try the simplest input `hi` as a control: if `hi` works but your complex prompt errors, the prompt hit a sensitive-word filter — revise it or contact relay support.
  5. **Network (thundering herd)**: a delay near 1s smells like TCP retransmission timeout — check latency/packet loss to the relay (ping, mtr); if latency >200ms, enable the relay's "cross-border acceleration" or switch to a nearer node.
  6. **Final confirmation**: enable the relay's debug mode and inspect the raw response; if it returns `{"error":"upstream timeout"}`, ask support to raise the Upstream Read Timeout allowlist.
- **Will I keep my settings and wallpapers after reinstalling or switching PCs?** The uninstaller leaves `%APPDATA%\DeepSeek Harness Desktop` in place. On a new PC, import your exported settings, copy your wallpaper images separately and select them again.

---

## 9. 协议与隐私 / License & Privacy

**中文**

- 本项目**自定义许可**:衍生项目不得商用(DeepSeek 官方、作者、有关项目贡献者及书面授权者除外),必须开源;详见 [LICENSE](../LICENSE)。
- 安装包和 ZIP 不含个人数据。桌面配置、壁纸和日志位于 `%APPDATA%\DeepSeek Harness Desktop`。Harness 会话和模型配置由 `DSH_HOME` 管理，默认为 `~/.dsh`。

**English**

- This project uses a **custom license**: no commercial use of derivative projects (except DeepSeek AI, the author, project contributors, and written-authorized parties); derivatives must stay open source. See [LICENSE](../LICENSE).
- Packages exclude personal data. Desktop settings, wallpapers and logs live under `%APPDATA%\DeepSeek Harness Desktop`. Harness stores sessions and model settings under `DSH_HOME`, which defaults to `~/.dsh`.
