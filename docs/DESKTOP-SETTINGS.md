# 桌面端设置插件

适用于 dsh-desktop 0.7.2 和 `@deepseek-ai/dsh@0.3.0-rc.4` 的 web profile。

## 如何使用

在会话页打开 Harness 的「设置」，选择末尾的「桌面端」（Desktop）。顶栏「设置」也会跳到这一页。空闲屏保、桌面通知、启动时自动检查更新可以直接切换。点击一行的名称或箭头打开桌面面板，按 Esc、点击「返回」或点击遮罩回到原页。

| 分组 | 桌面端项目 |
| --- | --- |
| 个性化与提醒 | 外观与壁纸、屏保、通知与勿扰、用量预算 |
| 远程访问与机器人 | 手机访问（PWA）、QQ 机器人、Telegram 机器人、Webhook 命令端点 |
| 服务与维护 | Harness 服务、配置备份与恢复、诊断与支持、软件更新 |

供应商、OpenAI 兼容网关和凭据在官方「设置 → 模型」管理。尚未配置模型时，顶栏「配置模型」也走这个入口。官方设置对话框提供配置文件操作。顶栏仍通过 `models/catalog` 读取模型，用 `settings/replace` 更改后续新会话的默认模型。

在「Harness 服务」面板展开「查看运行日志」可读取当前托管进程最近的启动输出和错误，方便排查登录、端口或插件故障。服务离线时仍可导出桌面日志或打开数据目录。手机 PWA 与 Webhook 共用桌面端的局域网网关。QQ 和 Telegram 机器人各自连接对应平台，无需开启该网关。这些入口与 Harness 的「远程连接」设置相互独立。

![官方设置中的桌面端分区](screenshots/desktop-settings.png)

## 随应用安装

1. 源码启动运行 `npm ci` 和 `npm start`。打包版内含 `plugins/dsh-desktop-settings/` 及独立的 `dist/harness-preload.js`，无需另装 React、运行 pnpm 或手改 profile。
2. 正常主窗口启动时，桌面端按启动配置的 `DSH_HOME`、继承的环境变量、`~/.dsh` 的优先级定位数据目录。相对路径以子进程工作目录为准。应用将包复制到 `<DSH_HOME>/profiles/web/node_modules/@dsh-desktop/settings/`，供外部 Node 读取。仅以系统屏保模式启动时跳过。
3. 对固定版本的 npx 命令、`dsh web` 或直启官方 `@deepseek-ai/dsh/lib/bin.js web`，把 `--patch <插件目录>/cordis.patch.yml` 插到 web 应用参数之前。rc.4 在原 bundle 列表、profile 和主目录的用户层之后组合该临时补丁。桌面端安装器不改写 `package.json`、`cordis.patch.yml`、锁文件或现有 bundle。首次创建的 profile 仍由 CLI 初始化。其它 profile 和无法识别的自定义命令沿用原启动方式。
4. 包中 `index.js` 仅提供空的 Host 入口。客户端工厂由 `window.__ModuleLoader__` 加载，通过 `ctx.locale`、`settings.section` 和 `settings.section.icon` 注册。网页未检测到本应用的桥时不注册分区。普通浏览器和手机不会得到桌面端权限。

每次启动对比内容摘要。相同文件直接复用，更新时先写完整临时目录，再把上一份受管包备份到 web profile 下的 `.desktop-settings-backup-*/settings`。同名用户依赖、非受管目录、被改过的文件及包目录链接均不会被覆盖。已由用户在 `dsh.profile.bundles` 中选择此包时不再追加补丁。请避免同时手工安装。

## 桥接和降级

- 内嵌页只获得 `window.dshDesktopSettings`。主窗口的完整 `window.dshDesktop` 不注入网页。主进程按 guest、主帧、托管状态和本次回环 origin 校验每次请求。桥只能打开固定面板、读取和切换三个布尔值，并接收顶栏跳转。写入和打开面板还要求近期用户操作。访问令牌、机器人密钥、目录和命令不经过此桥。
- 顶栏导航使用 rc.4 的 `sidebar.settings` 共享 store 的 `openSection`。插件未注册时直接打开本地设置抽屉。内嵌页无响应时最多等待 2.5 秒。**按住 Shift 点击顶栏「设置」**可以随时直达抽屉。
- 三个开关和本地抽屉使用同一份桌面配置。保存失败时显示错误并保留原值，关闭抽屉后重新读取开关状态。
- 安装失败会写入服务日志，照常启动原命令。带叠加层启动的进程在登录就绪前退出或超时，会立即去掉桌面端自己的补丁重试一次。后续自动重启保持降级，手动重启服务再尝试加载。网页侧故障可从本地抽屉查看「服务 → Harness 服务 → 查看运行日志」或导出诊断。
- 回退到旧版桌面端或单独运行普通 `dsh web` 时不会传这个补丁。若已卸载桌面端，可在服务停止后移走带 `.dsh-desktop-sha256` 标记的受管包。保留用户的 profile 配置及其它包。

## 本地验证

```powershell
npm run verify
# 可选，指向本机已安装的官方 rc.4，否则测试会走固定版本 npx。
$env:DSH_DESKTOP_DSH_BIN = 'D:\path\to\node_modules\@deepseek-ai\dsh\lib\bin.js'
npm run smoke
npm run test:settings
```

`verify` 包含离线安装、启动降级、白名单和无桥环境测试。后两项需要可运行 rc.4 的 Node 环境，在独立临时目录启动真实服务。`test:settings` 使用最近一次构建的 Electron 应用与空白配置，检查单一会话主界面、分区顺序、12 个面板跳转、开关同步、运行日志、模型配置入口和降级。回滚测试会故意让两次写入失败，在临时目录打印预期的 `EISDIR` 错误。完成后会清理临时目录。

手动验证时先记下原始开关值，确认官方设置与桌面面板两端状态一致后恢复原值。不要用真实凭据、远程访问授权或系统屏保注册做测试。
