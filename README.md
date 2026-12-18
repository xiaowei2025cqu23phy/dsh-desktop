
# DeepSeek Harness Desktop

中文 | [English](README.en.md)

[![build](https://github.com/xiaowei2025cqu23phy/dsh-desktop/actions/workflows/build.yml/badge.svg)](https://github.com/xiaowei2025cqu23phy/dsh-desktop/actions/workflows/build.yml)
[![release](https://img.shields.io/github/v/release/xiaowei2025cqu23phy/dsh-desktop)](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases)
[![license](https://img.shields.io/badge/license-custom-blue)](LICENSE)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的桌面客户端(Electron + TypeScript)。

## 这是什么

主窗口直接打开官方 Harness Web UI。工作区、文件、会话、审批和实验性插件都在这里使用。桌面端负责托管服务，并提供几个日常入口。

- 通过系统通知接收提问、审批和任务结果，按需开启勿扰时段。
- 在同一局域网内扫码连接手机，查看流式回复，在聊天中处理审批或问题。
- 使用 QQ、Telegram 或 Webhook 远程发起任务，在电脑端管理访问权限和预算。

会话保存在本机。发送给模型、配对设备或机器人的内容会通过相应通道传输。

## 目录

- [下载与安装](#下载与安装) · [新手部署三步走](#-新手部署三步走给第一次装的朋友)
- [功能亮点](#-功能亮点) · [演示](#演示)
- [快速开始](#快速开始) · [功能说明](#功能说明)
- [开发](#开发) · [与 harness 的通信协议](#与-harness-的通信协议) · [已知限制](#已知限制)
- [参考与致谢](#参考与致谢--acknowledgements) · [支持与联系](#支持与联系--support)

## 许可证与使用条款

本项目遵循**自定义许可协议**(见 [LICENSE](LICENSE)),核心条款:

- **不得商用**:任何衍生项目不得用于商业用途(DeepSeek 官方、本项目作者本人、有关项目贡献者及作者书面授权的个人/组织除外)。
- **必须开源**:任何衍生项目必须公开源代码,并同样遵守本协议。
- **更宽松授权**:作者保留对特定个人或组织授予更宽松协议条款的权利(包括商业使用许可),须经作者明确书面授权;未获书面授权者一律适用本协议默认条款。
- 第三方依赖组件(DeepSeek Harness、`@tencent-connect/qqbot-nodejs`、Electron 等)遵循各自许可证,详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与下文「参考与致谢」。

## 隐私说明

- 发布包(安装包 exe / zip)只包含应用代码与运行库,**不包含**任何本地配置、壁纸、访问令牌、API 密钥、会话数据或日志。
- 用户的壁纸、令牌与配置保存在系统用户目录(`%APPDATA%/DeepSeek Harness Desktop`),永远不会进入安装包或提交到仓库。
- 安装程序**不会删除**用户数据:卸载时保留 `%APPDATA%` 下的配置与壁纸(`deleteAppDataOnUninstall = false`)。
- 若从源码自行构建,构建产物同样不涉及上述用户数据。
- 发布包随附 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`(第三方组件清单),位于安装目录的 `resources/` 下;免安装版在 `resources/` 同级。

## 下载与安装

从 [GitHub Releases](https://github.com/xiaowei2025cqu23phy/dsh-desktop/releases) 下载,三种形态任选:

| 形态                   | 文件                                     | 说明                                                               |
| ---------------------- | ---------------------------------------- | ------------------------------------------------------------------ |
| **安装版(推荐)** | `DeepSeek-Harness-Desktop-Setup-*.exe` | NSIS 安装程序,双击安装,自动创建开始菜单与桌面快捷方式,可选安装目录 |
| 便携版                 | `DeepSeek.Harness.Desktop-*.win.zip`   | 解压即用,免安装,适合 U 盘携带                                      |
| 源码版                 | 克隆仓库`npm install && npm start`     | 自行构建                                                           |

安装版卸载时保留用户配置与壁纸(不会删除 `%APPDATA%` 数据);如需彻底清理请手动删除 `%APPDATA%/DeepSeek Harness Desktop`。

> 系统要求为 **Windows x64**。固定的 harness 版本声明支持 Node.js `^24.22.3 || >=26.13.1`。
> 打包版自带 Electron 运行时,数据库用其内置的 `node:sqlite`,不需要额外装数据库。系统 Node 只在两种情况下用到:源码构建/跑测试,以及用 `npx` 托管拉起 harness。
> 首次运行时，在内嵌 Web UI 的设置中配置模型密钥即可。

### 🆕 新手部署三步走(给第一次装的朋友)

安装包不包含智能体运行时与任何配置/密钥(隐私设计),新电脑只需三步:

1. **装 Node.js(LTS)**
   - 打开 https://nodejs.org/zh-cn/download ,下载 Windows Installer(.msi,符合上述版本要求),一路「下一步」;
   - 或 PowerShell 执行 `winget install OpenJS.NodeJS.LTS`;
   - 装完重开终端,`node -v` 能看到版本号即成功;
   - 国内网络慢可先执行 `npm config set registry https://registry.npmmirror.com`;
2. **装本桌面端**:下载上方安装版(或便携版解压),双击安装;
3. 打开**设置 → 模型**，配置供应商和 API Key。尚未配置模型时，也可以直接点击顶栏「配置模型」。

> 不需要手动安装 dsh:桌面端首次启动会用 `npx` 自动下载智能体运行时;
> 想用 QQ 机器人再加一步:QQ 开放平台注册机器人,把 AppID/Secret 填入「设置 → 桌面端 → QQ 机器人」(见 [QQ-BOT.md](docs/QQ-BOT.md))。

> 📖 完整安装、配置、手机端与 QQ 机器人使用步骤见 [实操指南(汉英双语)](docs/USAGE.md),接入钉钉/飞书/Home Assistant/iOS 捷径等更多方式见 [接入指南](docs/INTEGRATIONS.md)。
> 🤖 QQ 机器人完整指南(部署/平台权限/指令集/FAQ)见 [docs/QQ-BOT.md](docs/QQ-BOT.md);📱 手机 PWA 特色功能见 [docs/PWA.md](docs/PWA.md)。

## ✨ 功能亮点

- **内嵌 Web UI** 提供会话、工具和插件。桌面端托管单个 harness 实例，从它自己的启动输出取得地址和登录令牌。
- **屏保(可替换系统屏保)**:空闲 N 分钟自动全屏显示壁纸与时钟,点击/按键/滚轮/触摸立即退出(鼠标移动**不**退出,避免轻微抖动就闪退);**纯展示,不跑 agent 任务**,不消耗 token 与 CPU;可注册为 Windows 系统屏保,注册前自动备份原设置、取消时恢复。
- **手机 PWA** 支持扫码配对、工作区分组、搜索、流式 Markdown、插入指令、切模型、导出和断线恢复。审批和提问直接显示在对应会话中。
- **玻璃渐变主题** 提供极光、潮汐、晚霞三种配色，可叠加电脑端设置的手机壁纸。在浏览器信任的 HTTPS 连接上可缓存应用外壳。
- **QQ / Telegram 机器人通道**:私聊发指令即干活(群聊只聊天、不响应任何指令);打通**主动推送**(QQ 交互后 48h 窗口),任务完成、失败、要审批都会主动找你;低风险审批带「允许/拒绝」内联按钮,点一下即批(高风险操作转桌面端确认);访问控制为**平台侧关闭「允许被添加为好友」**(首次启用强制确认)+ 可选**openid 白名单**(留空 = 不限制)。
- **QQ 机器人体验(0.6.0+)**:未指定工作区的任务自动并入「默认任务会话」(不再刷屏;重启后仍复用同一会话);指定工作区用 `任务 @工作区名` 或「进入工作区后直接发」;`进展` 显示阶段(思考/工具/输出/完成+产物提示);任务过程默认静默、`播报` 按需开;机器人对话(私聊/群聊)集中放在可见的「机器人对话」工作区;**群聊仅聊天、不响应任何指令(含查询)**并带安全提醒;归档的会话可随时 `恢复 <会话id>`;完整指令集与部署/权限指引见 [QQ-BOT.md](docs/QQ-BOT.md)。
- **默认对话模式**:机器人开启后,普通消息直接进入纯对话(不绑定工作区),无需任何指令前缀。
- **统一设置**。在会话页的「设置 → 桌面端」管理壁纸、屏保、通知、预算、手机访问与机器人。供应商和密钥统一在「设置 → 模型」管理，顶栏可切换新会话的默认模型。
- **三端独立壁纸 + 拼豆像素滤镜**:主窗口 / 手机 / 屏保各配一张,导入自己的图片一键拼豆化(本地处理,不碰版权);内置五套壁纸包(深空 / 拼豆 / 星野 / 几何 / 赛博)一键应用到三端。
- **Harness 托管** 使用固定的 `@deepseek-ai/dsh@0.3.0-rc.4`，由系统分配端口，支持崩溃后自动重启。
- **通知与勿扰** 可分别控制审批、提问、任务完成和失败提醒。
- **用量预算** 保留日限额、月限额、费用倍率和超限处理。设定限额后，回合结束时估算用量。拒绝启动选项仅限制机器人、队列和定时任务。
- **维护** 提供配置备份与恢复、诊断、更新。托管进程的启动输出和错误可以在「Harness 服务」里展开查看。
- **SQLite 本地存储**:活动、审计与任务队列存入本地 SQLite(userData/local.db,零额外依赖),事务写入与索引查询,旧 JSON 数据首次启动自动迁移。
- **系统托盘常驻**:开机自启、一键启动屏保、快速打开 Web UI、更新提示。

## 演示

**桌面主窗口**直接显示官方会话页。点击顶栏「设置」进入[桌面端分区](docs/screenshots/desktop-settings.png)。

![桌面端主窗口](docs/screenshots/desktop.png)

**手机端**从配对进入会话列表，选择工作区里的对话即可继续。

<p>
  <img src="docs/screenshots/pwa-connect.png" width="31%" alt="扫码或填写令牌">
  <img src="docs/screenshots/pwa-sessions.png" width="31%" alt="按工作区浏览和搜索会话">
  <img src="docs/screenshots/pwa-chat.png" width="31%" alt="手机聊天和代码块">
</p>

以上截图使用临时配置和示例对话。

## 快速开始

```sh
npm install
npm start        # 构建并启动桌面端
```

首次启动默认执行 `npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open`。桌面端只连接本次进程在 stdout 报告的回环地址。

## 功能说明

### 模型切换

顶栏的「默认模型」下拉框列出当前已配置的全部 Provider 与模型:

- 顶栏选择通过 `settings/replace` 写入新会话的默认模型。`session/selectModel` 只更改单个会话。
- 在内嵌 Web UI 的「设置 → 模型」管理供应商、OpenAI 兼容网关、密钥和推理参数。原有配置继续生效。

### 桌面端设置

顶栏「设置」直达 Harness 设置中的「桌面端」。可直接切换空闲屏保、桌面通知和启动时检查更新。点击设置行打开对应的本地面板，点击「返回」或按 Esc 回到原页。

插件随应用自动加载。服务启动失败时仍可从顶栏打开本地抽屉，按住 Shift 点击「设置」也可直接打开。安装范围、回退方式和验证步骤见[桌面端设置插件](docs/DESKTOP-SETTINGS.md)。

### 屏保

在「设置 → 桌面端 → 屏保」中管理空闲检测和系统屏保。

| 配置             | 说明                            |
| ---------------- | ------------------------------- |
| 启用空闲检测     | 空闲达到阈值后自动进入全屏屏保  |
| 空闲几分钟后触发 | 默认 5 分钟                     |

屏保是**纯屏保**:全屏显示壁纸与时钟,不启动任何 agent 任务、不调用模型、不消耗 token。屏保的职责是遮挡屏幕,不是替你在无人看管时跑任务——那类需求请用「定时任务」或机器人通道,它们有独立的开关与配额。

**退出方式:点击、按键、滚轮、触摸均可立即退出**;鼠标移动不触发退出(避免鼠标抖动导致屏保闪退)。主进程也监听输入事件,即使页面卡住也能退出。

**防循环弹出**:系统屏保拉起(`/s`)与空闲检测自动激活都受 5 分钟退出冷却约束——用户点击退出后,5 分钟内不会被系统/空闲检测再次拉起,避免"关了又弹"。用户主动点击顶栏按钮不受此限制。

**注册为 Windows 系统屏保**:点击「注册为系统屏保」后,Windows 的锁屏/超时机制会用 `/s` 参数拉起本应用直接进入全屏模式(注册表 `HKCU\Control Panel\Desktop\SCRNSAVE.EXE`,无需管理员权限;注册前自动备份原设置,取消时恢复。重复点击只更新超时值,不会覆盖已保存的原设置备份)。

### Harness 服务

桌面端仅托管自己启动的实例。升级后会忽略旧配置的 `mode`、`port`、`url` 和 `launchToken`。你可以调整自动启动、工作目录、`DSH_HOME` 和退出行为。自定义启动脚本也需支持 `--port 0 --no-open` 并输出相同格式的登录 URL。

### 外观 · 壁纸

在「设置 → 桌面端 → 外观与壁纸」中分别设置各端的背景。

- **主窗口壁纸** 可透过顶栏、设置抽屉和内嵌会话页显示。桌面宠物可在外观设置中单独开启。
- **手机壁纸** 可以单独设置，手机端在「连接与外观」里控制是否显示。
- **屏保壁纸**:全屏背景图,带可调遮罩(0.1~0.9)保证文字可读。
- 图片会复制到应用数据目录(`%APPDATA%/DeepSeek Harness Desktop/wallpapers`),原图移动/删除不影响;支持 png/jpg/jpeg/gif/webp/bmp。

### 手机远程控制(PWA)

1. 打开「设置 → 桌面端 → 手机访问 (PWA)」，启用局域网网关。默认端口为 `3082`，实际地址和期限见面板。
2. 手机和电脑连接同一可信 Wi-Fi，使用系统相机扫码，或在浏览器中打开网关并填入令牌。首次带标识连接会自动登记设备。
3. 搜索会话、选择已有工作区或在预设根目录新建对话。输入框左下角的模型按钮只影响当前会话。生成中可排队、插入或停止，聊天右上角可导出 Markdown 或归档。
4. 点击连接状态打开「连接与外观」。短暂断线会自动重连，恢复聊天和仍有效的审批、提问。详情见[手机使用指南](docs/PWA.md)。

**令牌和二维码请勿分享。** 网关默认开启两小时。电脑端可暂停全部连接、限制设备、设置锁屏暂停或重新生成令牌。设备标识由客户端上报，怀疑令牌泄露时应换新。请勿把网关暴露到公网。

### QQ 机器人远程控制(可选)

「设置 → 桌面端 → QQ 机器人」填入在 [QQ 开放平台](https://q.qq.com) 注册机器人得到的 AppID/AppSecret 即启用(留空自动禁用),**并在开放平台关闭机器人的「允许被添加为好友」**(首次启用时会强制确认:只有你本人能把机器人加为好友/拉进群)。想再收紧可填「允许的用户 openid」(留空 = 不限制;QQ 的 openid 识别需企业主体,个人主体拿不到自己的 openid,发一条消息即可在设置页状态里看到自己的),也可设置**默认工作区/目录**(任务命令未指定时自动使用)。在 QQ 私聊机器人发送指令(发送任意无法识别的消息,机器人会自动回复完整指令集与示例):

| 指令                                        | 说明                                                                                                   | 示例                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `状态` / `会话` / `工作区` / `模型` | 查询类                                                                                                 | `状态`、`工作区`                             |
| `任务 <描述>`                             | 默认工作区执行任务                                                                                     | `任务 分析这个仓库的架构`                      |
| `任务 @<工作区名> <描述>`                 | 指定工作区执行                                                                                         | `任务 @qqbot 修复登录 bug`                     |
| `任务 目录:<路径> <描述>`                 | 指定目录执行(仅限工作区/预设根目录内)                                                                  | `任务 目录:D:/work 写一个脚本`                 |
| `进入`                                    | **纯对话**:不绑定工作区/目录,朋友模式                                                            | `进入`                                         |
| `进入 <工作区名/目录>`                    | 在该工作区对话(助手模式)                                                                               | `进入 qqbot`、`进入 D:/work`                 |
| *(对话模式)*                              | 直接发消息即可,无需前缀;agent 回复**自动推送**给你,全程无"已发送"噪音;`退出` 结束              | `帮我看看项目里的 TODO` → 💬 回复 → `退出` |
| `进展 <会话id>`                           | 任务实时进展(状态/工具统计/最新输出)                                                                   | `进展 session-xxxxxxxx`                        |
| `停止 <会话id>` / `打开 <会话id>`       | 停止任务 / 查看会话内容                                                                                | `停止 session-xxxxxxxx`                        |
| `允许` / `拒绝`                         | **审批应答**:agent 请求权限时允许/拒绝(多个待审批时带会话 id)                                    | `允许`、`拒绝 session-xxxxxxxx`              |
| `选 <编号>`                               | **选择题应答**:回答 agent 提问(多选 `选 1 3`,自定义 `选 自定义:…`,多题批次 `#2 选 1`)     | `选 2`                                         |
| `定时 <时长> <任务>`                      | **定时任务**:`定时 10分钟 检查更新`(10 分钟/5m/2小时/1天 一次性;`定时 每天9:00 写日报` 每天) | `定时 10分钟 检查更新`                         |
| `定时列表` / `取消定时 <编号>`          | 查看/取消已排定时任务                                                                                  | `取消定时 2`                                   |
| `目录 <路径>` / `文件 <路径>`           | 浏览工作区目录 / 查看文本文件(白名单内)                                                                | `目录 D:/work`、`文件 D:/work/README.md`     |
| `导出 <会话id>`                           | 将会话导出为 Markdown(保存在桌面端`exports/` 目录)                                                   | `导出 session-xxxxxxxx`                        |
| `用量`                                    | 今日用量统计(会话数/回合数/Token)                                                                      | `用量`                                         |
| `角色 <设定>`                             | **角色扮演**:设置对话模式角色(仅纯对话生效,与朋友提示词叠加);`角色 无` 清除                    | `角色 你是温柔的英语老师`                      |
| *(私聊发图片)*                            | **图片理解**:对话模式下直接发图片,agent 看图分析                                                 | 发一张截图 →`看看这张图有什么问题`            |

**按钮操作**:任务启动后自动附带「⏹ 停止 / 📋 进展 / 📖 打开」按钮;审批推送带「✅ 允许 / ❌ 拒绝」;单选提问带选项按钮——点一下即操作/应答,基本不用打字。

**模式提示词**:`任务 xxx` 等指令下,agent 以**专业助手**身份工作;对话模式下以**朋友**口吻聊天;两套提示词可在桌面端「设置 → 桌面端 → QQ 机器人」自定义(留空 = 不注入)。**角色扮演**:`角色 <设定>` 为对话模式叠加角色(如"你是温柔的英语老师"),`角色 无` 清除,在桌面端同样可预设默认角色。

**图片理解**:对话模式下直接给机器人发图片(私聊),agent 自动"看图说话",无需任何额外配置。

**对话可见性**:QQ/Telegram 的对话会话在手机 PWA 侧边栏「🤖 机器人对话」分组**置顶显示**,点开即可看到完整聊天记录并实时流式同步。

典型流程:`工作区` 查看列表 → `进入 qqbot` → 连续对话 → `退出`。

基于 [@tencent-connect/qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs)(WebSocket 长连接),协议参考 [QQ 开放平台 API v2 文档](https://bot.q.qq.com/wiki/develop/api-v2/)(消息收发/消息类型/事件订阅)与 [Agent QQBot 接入指南](https://bot.q.qq.com/wiki/agent-qqbot/)。QQ 官方机器人以**被动回复**为主,但与机器人交互后 48 小时内支持**主动推送**;长回复自动分段。**agent 需要审批/提问时会主动推送通知**(QQ 交互窗口内与 Telegram 均可即时送达;低风险审批带「允许/拒绝」内联按钮,点一下即可应答;**高风险操作——写入/删除/执行等——只转桌面端确认,聊天侧「允许」无效**),推送失败时待办仍会附加在下次消息的回复末尾提醒。手机端同样支持审批:会话中出现审批/提问卡片,一键允许/拒绝或作答。QQ/Telegram 均可开启**默认对话模式**:非指令消息直接进入纯对话(不绑定工作区),无需先发「进入」。

## 开发

```sh
npm run build    # tsc 编译 main/preload/renderer/remote 到 dist/,再 esbuild 打包 PWA、复制静态资源
npm start        # 构建 + electron .

npm test         # 离线测试套件(无需 harness):指令解析、RPC 协议、审批流、任务队列、SQLite、网关断开
npm run lint     # ESLint(flat config,含类型感知规则)
npm run smoke             # 临时 DSH_HOME、真实 Harness 和本地模拟模型
npm run test:settings     # 隔离的 Electron + 官方设置和本地面板
node scripts/check-ui.mjs # 隔离的 Electron + 真实网关、模拟手机会话
node scripts/check-ui.mjs --live # 使用真实 rc.4 和回环模型联调手机页面

npm run pack         # 打包安装版 + 免安装 zip 到 release/
npm run pack:zip     # 只出免安装 zip
npm run pack:portable # 只出单文件 portable exe
```

类型检查分三套(主进程 / 渲染进程 / PWA);另有 `tsconfig.scripts.json` 对 `scripts/*.mjs` 做 `checkJs` 扫描。CI 在 push 与 PR 上跑:三套类型检查 + 脚本 checkJs + 构建 + ESLint + `npm test`。

> 脚本 checkJs 只以 `scripts/` 目录下的报错判定成败:`scripts/*.mjs` 会 `require` 编译产物 `dist/`,而 `dist/` 是 tsc 的降级输出(类型断言在 emit 时被擦除),对它做 `checkJs` 得到的报错不代表源码有问题——源码已由上面三套类型检查完整覆盖。CI 因此显式过滤掉 `dist/` 的噪声。

调试开关:

- `--remote-debugging-port=9222` 启动时启用 CDP,可用 `node scripts/cdp-eval.mjs '<表达式>'` 检查页面状态。
- `--ss-debug` 启动时,屏保窗口保持打开(禁用空闲退出),便于调试屏保画面。
- `node scripts/mux-test.mjs <baseUrl>` 端到端管线测试:设置默认模型 → 建会话 → 发提示 → 订阅事件流(会消耗少量模型调用)。

### 结构

```
src/main/            主进程
  index.ts           入口(单实例锁、/s 屏保参数、事件桥、启动编排)
  config.ts          配置读写与老配置迁移(userData/config.json)
  ipc.ts             IPC 处理器注册
  harness.ts         进程托管、启动 URL 解析、就绪检查和崩溃重启
  client.ts          HTTP RPC 客户端(POST /api/<method> + mux 事件流)
  rpc-protocol.ts    固定版本的方法及参数映射
  remote-mux.ts      WebSocket 多路订阅和交互应答
  gateway.ts         局域网网关(Bearer token、设备暂停/拉黑、RPC 与文件白名单、SSE)
  tls-cert.ts        自签 X.509 证书生成(纯 node:crypto,供 PWA 离线外壳用)
  remote-commands.ts 远程指令处理器(QQ/TG/PWA 共用:任务、审批、提问、会话、定时)
  remote-util.ts     远程指令的纯工具函数(可单测)
  qq-bot.ts          QQ 适配器(门禁、按钮身份、推送、诊断)
  qq-commands.ts     QQ 指令解析(纯函数,可单测)
  qq-onboard.ts      QQ 扫码绑定流程
  telegram-bot.ts    Telegram 适配器
  models.ts          模型目录与默认模型切换
  settings-bundle.ts web 插件安装与启动参数
  settings-bridge.ts 内嵌页面的受限设置桥
  screensaver.ts      屏保(空闲检测、全屏窗口、系统屏保注册)
  appearance.ts      三端壁纸与拼豆滤镜
  db.ts              SQLite 本地存储(活动/审计/任务队列,含旧 JSON 迁移)
  event-hub.ts       mux 事件广播
  notifications.ts   通知分级与勿扰时段
  updater.ts         版本检查
  diagnostics.ts     诊断信息收集
  tray.ts / windows.ts  托盘与窗口管理
src/preload.ts       预加载(IPC 桥,渲染进程不直接接触 Electron)
src/renderer/        渲染进程(经典脚本,无打包器)
  index.html         主窗口（精简顶栏、内嵌 webview、设置抽屉）
  main.ts            主窗口逻辑
  screensaver.html   全屏屏保(壁纸 + 时钟)
src/remote/          手机 PWA(网关直接托管)
  index.html app.css  玻璃渐变外壳与响应式布局
  app.ts pairing.ts   会话导航和配对
  sessions.ts list.ts 工作区分组、搜索和新对话
  chat.ts requests.ts 流式消息和交互卡片
  api.ts events.ts    网关请求与 SSE 重连
  sw.js               公开外壳缓存
  manifest.webmanifest + 图标
scripts/             构建、冒烟、端到端与离线测试脚本
```

### 与 harness 的通信协议

桌面端固定适配 `@deepseek-ai/dsh@0.3.0-rc.4`。登录令牌换取的 Cookie 用于 HTTP RPC 和 WebSocket 握手。历史使用 `session/events`，实时更新通过 `/api/remote.mux` 的 `session/follow` 订阅。具体参数、示例帧和隔离测试见 [Harness 0.3 契约](docs/HARNESS-0.3-CONTRACT.md)。

> ⚠️ **本项目已冻结**:只做必要的正确性修复,不再跟随 harness 版本演进。
> 旧版本的兼容性记录保存在 [兼容性与冻结说明](docs/COMPATIBILITY.md)。

## 已知限制

- 审批只有「允许一次 / 拒绝」两种选择,这不是界面偷懒:`@deepseek-ai/dsh-user-approval` 里 `ApprovalOutcome` 是封闭枚举(`allowed-once` / `rejected` / `cancelled` / `unavailable`),协议里**不存在「一直允许」**。想减少审批次数请用 DSH 的权限预设(permission presets)。
- 审批卡片能展示的信息上限是「工具名 + 原因」两项文本:协议里审批请求的客户端可见字段只有 `toolName`、`callId`、`reason`,**不含工具参数**。原因字段通常包含完整命令,手机端已按 markdown 完整渲染(过长可展开)。
- 手机端的草稿只保留在当前连接的内存里。断开连接、关闭或刷新页面后需要重新输入。
- 屏保为纯展示(壁纸 + 时钟),不承载交互;需要看 agent 在做什么请回到主窗口的 Web UI 或手机 PWA。
- 系统屏保注册仅支持 Windows(注册表方案,注册前自动备份原设置,取消时恢复);macOS/Linux 可用内置空闲检测模式。
- 屏保窗口内禁用了系统休眠时的自动唤醒逻辑(跟随系统屏保行为)。

## 参考与致谢 / Acknowledgements

本项目站在众多优秀开源项目的肩膀上,在设计与实现中参考、依赖并致谢以下项目及其维护者:

| 项目                                                                                                                        | 贡献                                                                                                                              | 许可     |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------- |
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)                                              | 核心 Agent 引擎与 HTTP RPC / 事件流协议(`dsh-host-apiproxy`:一元 RPC、mux 事件流、settings/credentials/llm 域),桌面端、手机 PWA 与机器人通道都建立在它之上 | MIT      |
| [tencent-connect/qqbot-nodejs](https://github.com/tencent-connect/qqbot-nodejs)                                              | QQ 开放平台机器人 Node SDK:WebSocket 网关、消息收发、主动推送(48h 窗口)与内联键盘审批按钮                                        | MIT      |
| [tencent-connect/qqbot-agent-sdk](https://github.com/tencent-connect/qqbot-agent-sdk)                                        | 扫码登录(onboard:create_bind_task / AES-GCM 凭据解密)与审批内联键盘的协议参考实现                                                | MIT      |
| [tencent-connect/dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot)                                                    | 官方 QQ×DSH 插件:指令集、会话映射与事件展示的设计参考                                                                            | 各自许可 |
| [electron](https://github.com/electron/electron) 与 [electron-builder](https://github.com/electron-userland/electron-builder) | 桌面壳与打包分发                                                                                                                  | MIT      |
| [node-qrcode](https://github.com/soldair/node-qrcode)                                                                        | 手机扫码配对与 QQ 扫码登录的二维码生成                                                                                            | MIT      |

QQ 机器人通道的协议细节参考了 [QQ 开放平台 API v2 文档](https://bot.q.qq.com/wiki/develop/api-v2/) 与 [Agent QQBot 接入指南](https://bot.q.qq.com/wiki/agent-qqbot/)。

同时感谢 DeepSeek Harness 社区与本项目测试过程中提供反馈的各位使用者。完整第三方组件与许可证清单(含间接依赖)见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md),发布包内随附一份。

如果你也是这些项目的维护者——谢谢你们的工作,让这个项目成为可能 🙏

## 支持与联系 / Support

觉得有用?欢迎加入内测交流群反馈问题、提出建议;也可以请作者喝杯咖啡 ☕

| 内测交流群(QQ)                              | 微信赞赏                                        |
| ------------------------------------------- | ----------------------------------------------- |
| <br />![QQ 群](assets/support/qq-group.jpg) | ![微信赞赏码](assets/support/wechat-reward.jpg) |
