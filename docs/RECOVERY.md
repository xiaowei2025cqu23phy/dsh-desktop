# Windows x64 自用恢复卡

桌面端 **0.7.4** 的本地恢复包位于 `release/recovery-kit-0.7.4-rc.4/`，不纳入 Git。包内固定 **DSH 0.3.0-rc.4** 和 **Node 26.13.1**。桌面端提交号、构建时间、插件和已安装依赖版本见 `manifest.json`。

三个 ZIP 只含程序。校验值用于发现传输损坏，请从可信来源取回整包，单独保存一份校验清单。

## 1　先找齐数据，分开保管

完全退出托盘和它托管的服务后再复制数据。保留原件，优先用副本试恢复。

- 桌面数据在 `%APPDATA%\DeepSeek Harness Desktop`，开发版目录名多 `-dev`。保留 `config.json`、`config.json.bak`、`local.db` 及其伴随文件。个人图在 `wallpapers\`，换路径后重新选图。手动导出不会复制壁纸、会话或密钥。
- 实际 Harness 目录依次看「Harness 服务」里指定的 `DSH_HOME`、启动进程的同名环境变量、`%USERPROFILE%\.dsh`。相对路径以配置的工作目录为准。诊断里 `harness.launch.dshHome` 可辅助确认，用户名可能已遮盖。备份整个目录，含 `sessions`、数据库、`profiles\web` 和存储。工作区文件另外备份。
- 本地模型凭据可能来自 `DSH_HOME\.credentials.yaml`、环境变量、工作目录或 `DSH_HOME` 下的 `.env`。桌面的自动配置及备份可能含网关令牌和机器人密钥，HTTPS 私钥也在桌面数据目录。加密另存，不放入程序包。演练时保持空白，正式恢复后逐项重配并检查旧授权和定时任务。

## 2　断网，用新 Windows 用户、空目录演练

从包目录打开 PowerShell。`D:\dsh-test` 可替换成任意短的、可写的新路径。先校验，再解压。任一步失败就停下重新取包。

```powershell
$ErrorActionPreference = 'Stop'
$base = 'D:\dsh-test'
$sums = Get-Content .\SHA256SUMS.txt
if ($sums.Count -ne 5) { throw '清单不完整' }
foreach ($file in 'desktop.zip','node-v26.13.1-win-x64.zip','dsh-runtime.zip','manifest.json','RECOVERY.md') {
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash
  if ("$hash  $file" -notin $sums) { throw "校验失败 $file" }
}
New-Item -ItemType Directory -Path $base | Out-Null
foreach ($item in 'desktop','runtime','workspace','home','cache') {
  New-Item -ItemType Directory -Path "$base\$item" | Out-Null
}
$archives = @{'desktop.zip'="$base\desktop";'dsh-runtime.zip'="$base\runtime";'node-v26.13.1-win-x64.zip'=$base}
foreach ($item in $archives.GetEnumerator()) {
  tar.exe -xf $item.Key -C $item.Value
  if ($LASTEXITCODE) { throw "解压失败 $($item.Key)" }
}
$node = "$base\node-v26.13.1-win-x64\node.exe"
$bin = "$base\runtime\node_modules\@deepseek-ai\dsh\lib\bin.js"
$env:DSH_HOME = "$base\home"
$env:npm_config_cache = "$base\cache"
$env:npm_config_offline = 'true'
Set-Location "$base\workspace"
& $node --version
& $node $bin web --port 0 --no-open
```

应打印 `v26.13.1` 和本机临时地址。在本机打开完整地址确认官方页面可见，勿外传其中的令牌。按 Ctrl+C 停止直启服务。

## 3　再验桌面补丁和离线重启

继续在同一个 PowerShell 中操作。首次启动前写入直启命令，避免默认 `npx` 取包。下面只用于干净的测试用户。

```powershell
$data = "$env:APPDATA\DeepSeek Harness Desktop"
if (Test-Path -LiteralPath $data) { throw '已有桌面数据，请改用新用户' }
New-Item -ItemType Directory -Path $data | Out-Null
$cmd = '"{0}" "{1}" web --port 0 --no-open' -f $node,$bin
$cfg = @{harness=@{command=$cmd;cwd="$base\workspace";dshHome=$env:DSH_HOME};updater=@{autoCheck=$false}}
[IO.File]::WriteAllText("$data\config.json", ($cfg | ConvertTo-Json -Depth 5))
& "$base\desktop\DeepSeek Harness Desktop.exe"
```

打开官方设置中的「桌面端」。诊断应显示 `harness.launch` 的 `launcher=node`、`externalNode=v26.13.1` 和 `settings=patch`。`profile` 表示已有同名插件，`fallback` 时查看 `settingsReason`。按住 Shift 点设置可进本地抽屉。断网重启服务，再退出托盘重开，检查两处设置仍可用。模型调用仍需供应商。

正式恢复时先核对旧配置和路径，使用「Harness 服务」填入 `$cmd` 展开的完整文本并切回实际数据副本。`DSH_DESKTOP_DSH_BIN` 仅供测试脚本选择 CLI。确认旧会话和壁纸后再逐项启用外部连接。

## 重新封存

在仓库内运行 `npm run verify`。桌面 ZIP 的版本和提交号必须分别与 `package.json` 和当前 Git HEAD 一致。

- 首次封存时，准备[官方 Windows x64 Node ZIP](https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip)。在独立空目录运行 `npm install --save-exact --include=optional @deepseek-ai/dsh@0.3.0-rc.4`，保留根清单和锁文件。复建时用这两份清单运行 `npm ci --include=optional`。不要先用运行目录启动服务。
- 如果只更新桌面端，先校验旧包，再复用其中的 Node ZIP，并把 `dsh-runtime.zip` 解压到独立空目录作为 `--runtime`。

在仓库根目录按实际路径运行下例。`--out` 必须指向尚不存在的目录。校验已有恢复包只需执行最后一行。

```powershell
node scripts/make-recovery-kit.mjs `
  --desktop release/DeepSeek.Harness.Desktop-0.7.4-win.zip `
  --node-zip node-v26.13.1-win-x64.zip `
  --runtime runtime `
  --out release/recovery-kit-0.7.4-rc.4
node scripts/make-recovery-kit.mjs --verify release/recovery-kit-0.7.4-rc.4
```
