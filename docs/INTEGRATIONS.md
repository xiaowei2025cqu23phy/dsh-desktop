# 远程控制接入指南 / Remote Control Integration Guide

> 汉英双语 / Bilingual (中文 · English)

本文介绍如何通过 **Webhook 命令端点** 把任意设备/服务接入 dsh-desktop 远程控制。
This guide shows how to hook any device or service into dsh-desktop remote control through the **Webhook command endpoint**.

## 0. 准备 / Prerequisites

**中文**
1. 桌面端「设置 → 桌面端 → 手机访问 (PWA)」勾选启用,记下:局域网地址(如 `http://192.168.1.5:3082`)、端口、**访问令牌**。
2. 端点:`POST /api/command`,请求头 `Authorization: Bearer <令牌>`,JSON 体 `{"text":"<指令>"}`。
3. 支持的指令与 QQ/Telegram 相同:状态 / 会话 / 工作区 / 任务 / 进入(对话模式)/ 进展 / 停止 / 打开 / 模型 / 退出。

**English**
1. In the desktop app, enable **Settings → Desktop → Mobile access (PWA)** and note: the LAN address (e.g. `http://192.168.1.5:3082`), the port, and the **access token**.
2. Endpoint: `POST /api/command` with header `Authorization: Bearer <token>` and JSON body `{"text":"<command>"}`.
3. Supported commands are the same as QQ/Telegram: 状态(status) / 会话(sessions) / 工作区(workspaces) / 任务(run) / 进入(chat mode) / 进展(progress) / 停止(cancel) / 打开(open) / 模型(models) / 退出(exit).

---

## 1. 命令行 / curl (脚本、定时任务)

**中文**:Windows/Linux/macOS 都可直接用 curl 发指令,适合脚本与计划任务。
**English**: Works everywhere with curl — great for scripts and scheduled jobs.

```bash
# 查状态 / status
curl -X POST http://192.168.1.5:3082/api/command \
  -H "Authorization: Bearer <令牌>" \
  -H "Content-Type: application/json" \
  -d '{"text":"状态"}'

# 运行任务 / run a task
curl -X POST http://192.168.1.5:3082/api/command \
  -H "Authorization: Bearer <令牌>" \
  -H "Content-Type: application/json" \
  -d '{"text":"任务 备份项目到 release 分支"}'
```

---

## 2. 钉钉群机器人 / DingTalk Group Bot

**中文**
1. 钉钉群 → 群设置 → 智能群助手 → 添加机器人 → 自定义(Webhook),复制 Webhook 地址。
2. 用「加签」安全设置时,把密钥填入下方脚本;否则留空。
3. 任意成员在群里发 `任务 xxx`,机器人回调 → 桌面端执行 → 结果发回群里。

**English**
1. DingTalk group → Group Settings → Smart Group Assistant → Add bot → Custom (Webhook); copy the webhook URL.
2. If "signature" security is enabled, put the secret in the script below; otherwise leave it empty.
3. Any member can send `任务 xxx` in the group; the bot relays it to the desktop app and posts the result back.

```python
# dingtalk_bridge.py —— 钉钉群机器人转发器(部署在可访问 3082 的机器上)
import hmac, hashlib, base64, time, urllib.parse, urllib.request, json

WEBHOOK = "https://oapi.dingtalk.com/robot/send?access_token=XXXX"
SECRET = ""  # 加签密钥(未启用留空)
DSH = "http://127.0.0.1:3082/api/command"
TOKEN = "<桌面端访问令牌>"

def sign():
    if not SECRET: return ""
    ts = str(round(time.time() * 1000))
    s = f"{ts}\n{SECRET}".encode()
    sig = base64.b64encode(hmac.new(SECRET.encode(), s, digestmod=hashlib.sha256).digest())
    return f"&timestamp={ts}&sign={urllib.parse.quote_plus(sig.decode())}"

def send(text):
    body = json.dumps({"msgtype": "text", "text": {"content": text}}).encode()
    req = urllib.request.Request(WEBHOOK + sign(), data=body, headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=10)

def run_cmd(text):
    body = json.dumps({"text": text}).encode()
    req = urllib.request.Request(DSH, data=body, headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["reply"]

# 钉钉回调入口(Flask 示例):
# @app.route("/ding", methods=["POST"])
# def on_ding():
#     content = request.json["text"]["content"].strip()
#     reply = run_cmd(content)
#     send(reply)
#     return "ok"
```

---

## 3. 飞书群机器人 / Feishu (Lark) Group Bot

**中文**
1. 飞书群 → 设置 → 群机器人 → 添加机器人 → 自定义机器人,复制 Webhook。
2. 与钉钉思路相同:机器人收到群消息 → 调用 `/api/command` → 结果回传。

**English**
1. Feishu group → Settings → Group bots → Add bot → Custom bot; copy the webhook URL.
2. Same idea as DingTalk: the bot receives group messages → calls `/api/command` → posts the reply back.

```python
# feishu_bridge.py —— 飞书群机器人转发器
import urllib.request, json

WEBHOOK = "https://open.feishu.cn/open-apis/bot/v2/hook/XXXX"
DSH = "http://127.0.0.1:3082/api/command"
TOKEN = "<桌面端访问令牌>"

def send(text):
    body = json.dumps({"msg_type": "text", "content": {"text": text}}).encode()
    req = urllib.request.Request(WEBHOOK, data=body, headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=10)

def run_cmd(text):
    body = json.dumps({"text": text}).encode()
    req = urllib.request.Request(DSH, data=body, headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["reply"]

# 飞书回调入口(Flask 示例):接收 event → 解析 text → run_cmd → send
```

---

## 4. Home Assistant

**中文**:在 configuration.yaml 里加一个 REST 命令开关,即可用自动化/语音控制电脑。
**English**: Add a REST command switch in configuration.yaml to control the PC from automations or voice.

```yaml
rest_command:
  dsh_command:
    url: "http://192.168.1.5:3082/api/command"
    method: post
    content_type: application/json
    headers:
      Authorization: "Bearer <令牌>"
    payload: '{"text": "{{ command }}"}'
```

然后就能在自动化/脚本里:`service: rest_command.dsh_command`,data:`command: 任务 备份数据库`。语音:`“好的,执行任务 备份数据库”`。
Then use it in automations/scripts: `service: rest_command.dsh_command` with `command: 任务 备份数据库`, even via voice assistants.

---

## 5. iOS 快捷指令 (Shortcuts)

**中文**
1. 快捷指令 App → 新建快捷指令 → 添加「获取 URL 内容」。
2. URL:`http://192.168.1.5:3082/api/command`;方法 POST;请求头加 `Authorization: Bearer <令牌>`;请求体 JSON:`{"text": "状态"}`。
3. 把快捷指令加到主屏幕/锁屏/语音(Siri),即可一键查状态、发任务。

**English**
1. Shortcuts app → New Shortcut → add "Get Contents of URL".
2. URL: `http://192.168.1.5:3082/api/command`; method POST; add header `Authorization: Bearer <令牌>`; request body JSON: `{"text": "状态"}`.
3. Add the shortcut to Home Screen / Lock Screen / Siri — one tap to check status or launch tasks.

---

## 6. 其他 Webhook 服务 / Other Webhook Services

**中文**:任何能发 HTTP POST 的服务(IFTTT Webhook、Zapier、n8n、Node-RED、Windows 任务计划)都可以按同一格式接入:
`POST /api/command` + `Authorization: Bearer <令牌>` + `{"text":"<指令>"}`,响应 `{"ok":true,"reply":"<结果>"}`。

**English**: Any service that can send an HTTP POST (IFTTT Webhook, Zapier, n8n, Node-RED, Windows Task Scheduler) can integrate the same way:
`POST /api/command` + `Authorization: Bearer <token>` + `{"text":"<command>"}` → `{"ok":true,"reply":"<result>"}`.

---

## 安全提示 / Security Notes

**中文**
- 令牌等同于电脑控制权,请勿泄露;在「设置 → 桌面端 → 手机访问 (PWA)」可随时重新生成(旧令牌立即失效)。
- **有效令牌即访问权**:`/api/command`、`/api/rpc`、`/api/respond` 都只校验令牌 + 来源是否为可信局域网地址,通过即直接执行,没有额外的确认环节。脚本/钉钉/飞书等拿到令牌即可直接发指令。换句话说,**任何拿到令牌的人都能远程操控这台电脑**——不要把令牌写进会泄露的脚本、CI 变量或公开仓库。
- 因此真正的安全边界只有两条:**仅可信局域网可达**(只服务回环与 10.x / 172.16-31.x / 192.168.x 私网地址)与**令牌保密**。
- 控制权在桌面端:可一键**暂停**全部连接(立即断开已建立的连接)、对单个设备**暂停/拉黑**(被拉黑或已暂停的设备令牌正确也拒绝),锁屏/睡眠自动暂停(可在设置关闭)。
- 设备身份取客户端自报的 `x-dsh-device`:脚本请求不带该头,因此**按设备暂停/拉黑只对如实上报标识的客户端(手机 PWA)生效**;要立即切断脚本来源,请用「重新生成访问令牌」或「暂停全部连接」。
- **监听地址**:默认 0.0.0.0 会同时监听 VPN/虚拟网卡等所有接口;只用一张网卡时建议改为「仅当前局域网 IP」（原地址失效时自动暂停，重选地址后手动恢复）。
- 仅在可信局域网使用。不要通过端口转发或隧道把网关暴露到公网。
- Webhook 与手机 PWA 共用端口和令牌。暂停、到期或关闭手机访问时，Webhook 也会停止服务。默认情况下，锁屏或睡眠后需在电脑端手动恢复。

**English**
- The token equals control of your PC — never leak it; regenerate it anytime in **Settings → Desktop → Mobile access (PWA)** (the old one stops working immediately).
- **A valid token is the only access decision**: `/api/command`, `/api/rpc` and `/api/respond` check the token plus a trusted-LAN source address and then run the request directly — there is no extra confirmation step. A script / DingTalk / Feishu bridge holding the token can send commands immediately. In other words, **anyone holding the token can drive this PC** — never put it in a script, CI variable or public repo that might leak.
- The real boundaries are therefore just two: **LAN-only reachability** (loopback and 10.x / 172.16-31.x / 192.168.x private addresses only) and **token secrecy**.
- Control stays on the desktop: **pause every connection** at once (established connections drop immediately), pause/blacklist an individual device (a paused or blacklisted device is rejected even with a valid token), auto-pause on lock/sleep (can be disabled in settings).
- Device identity comes from the client-reported `x-dsh-device` header: scripts don't send it, so **per-device pause/blacklist covers clients that report an identity (the phone PWA)**. To cut off a script source immediately, **regenerate the access token** or pause every connection.
- **Bind address**: the default 0.0.0.0 also listens on VPN and virtual adapters; on a single-NIC machine, bind to the current LAN IP instead (re-enable after switching networks).
- Use a trusted LAN only. Keep the gateway off the public internet, including through port forwarding and tunnels.
- Webhooks share the phone gateway’s port and token. They stop working when mobile access pauses, expires or is turned off. By default, you need to resume access on the PC after locking it or putting it to sleep.
