# Harness 0.3.0-rc.4 桌面端契约

官方 CLI 固定为 `@deepseek-ai/dsh@0.3.0-rc.4`，包内 `engines.node` 声明为 `^24.22.3 || >=26.13.1`。Windows 上用 Node 26.13.1 和 26.8.1 在隔离的 `DSH_HOME` 下完成了实测。26.8.1 处于上游声明范围以外。桌面端调用可以写 `client.rpc('session.list')`，传输层只发斜杠方法。

## 启动和登录

1. 启动 `npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open`。系统分配端口。只认本次进程输出的完整行 `dsh web: http://127.0.0.1:<port>/?token=<43 位 base64url>`。取 URL 的 origin 作 `baseUrl`，旧配置中的端口、地址、模式和连接令牌失效。
2. `GET /?token=…` 禁止自动跳转。303 响应的 `Set-Cookie` 给出 `dsh-auth-<id>=v1.…`。HTTP 和 WebSocket 握手都带这个 Cookie。Bearer 无效。Web UI 用自己所在实例的完整启动 URL 登录。
3. 仅用带 Cookie 的 `GET /` 返回 200 判断就绪。桌面端为官方 npx 首次安装预留 20 分钟，本地命令为 5 分钟。收到 URL 后登录检查限时 60 秒。进程退出时丢弃地址、Cookie 和所有流。不要把带令牌的 URL 写进状态或诊断报告。

主窗口启动时，在 `web` 和 `--port` 之间加入桌面端专用的 `--patch <绝对路径>`。该选项仅对本次进程有效，不能写回保存的命令模板。安装、来源限制和去掉补丁重试的规则见[桌面端设置插件](DESKTOP-SETTINGS.md)。

## 一元 RPC

`POST /api/session/list`，正文为 JSON，路径与 `method` 一致。响应必须匹配 `rpcId`。

```json
{"type":"client-request","rpcId":"p","method":"session/list","payload":{"args":{"_request":{}}}}
{"type":"server-response","rpcId":"p","result":{"ok":true,"value":{"items":[]}}}
```

HTTP 200 也可能含 `result:{ok:false,error:{code,message,details}}`。例如无可用模型时选模返回 `session/model-unavailable`。无返回值的成功响应可省略 `value`。

| 方法 | `payload.args`（示意） | 成功值 |
| --- | --- | --- |
| `session/list` | `{_request:{}}`，可选 `cursor` 在 `_request` 内 | `{items}`，标题在 `projections.values.title` |
| `session/events` | `{request:{address:{kind:"session",sessionId},maxMessages:40}}` | `{cursor,records,hasMore}`，按时间正序，记录为 `{type:"event",event}`。可选 `throughSeq` 含上界，`beforeSeq` 不含上界。省略前者即读到最新 |
| `session/create` | `{request:{}}`，可传 `workspaceId` 或 `cwd`，二者互斥。可传 `agentPreset`、`sessionId` | `{sessionId,agentPreset?}`，以返回的 ID 为准 |
| `session/prompt` | `{request:{requestId,sessionId,mode:"queue",content:[{type:"text",text:"你好"}]}}` | `{accepted:true}` 仅表示入队。可用 `steer`。缺少 `requestId` 时客户端生成 UUID |
| `session/cancel` | `{request:{sessionId}}` | `{accepted:true}`，中止回合以 `turn/end` 的 `data.reason.kind="aborted"` 确认 |
| `session/rename` | `{request:{sessionId,title}}` | `{title,seq}` 和 `session/title` 事件的序号一致 |
| `session/selectModel` | `{request:{sessionId,provider,model,reasoningEffort?}}` | `{selected}`，作用于指定会话 |
| `models/catalog` | `{}` | `{default,routableProviders,groups,failures}`，无凭据时 `groups` 可为空 |
| `llm/listProviders`、`llm/listConfigurableProviders` | `{}` | 已注册路由数组、可配置供应商数组 |
| `llm/discoverModels` | `{settingsNs:"llm-pi-ai",request:{api,baseURL,apiKey?}}` | 网关返回的模型数组 |
| `settings/describe` | `{}` | `{writable,hasDocument,namespaces}` |
| `settings/replace` | `{ns:"agent-default-model",section:{provider,model}}` | 设置命名空间视图，重读 `models/catalog.default` 确认新默认值 |
| `settings/update`、`settings/mutate` | `{ns,patch}`、`{ns,ops}` | 设置命名空间视图 |
| `credentials/describe`、`credentials/set` | `{refs:[…]}`、`{ref,value}` | 凭据元信息、无返回值 |

设置迁移由 rc.4 的 `dsh-settings` 负责。首次启动时若存在旧 `settings.yaml`，上游会先改名为 `settings.yaml.imported`，再导入当前 profile。桌面端不再预先改写它。打开当前设置文档及编辑供应商、凭据均由官方设置处理。表中的发现和写入供应商相关 RPC 仅用于隔离合约测试构造测试模型，桌面端只保留模型目录和默认选择。

官方模型页保存时，已有的 `$events` 流会收到 `settings/document-updated`、`credentials/record-updated`、`credentials/reference-updated` 或 `llm/adapters-updated`。桌面端只递增 `modelsRevision`，在下次状态检查时刷新顶栏模型列表。事件内容不会转发给渲染进程或手机，内嵌会话也不会重载。

`session.history` 在本地把 `session/events.records` 映射成 `events`，保留每条记录的 `event` 包装。旧模型目录别名走 `models/catalog`。`host.describe` 只兼容默认选模字段，不提供版本或目录。工作区列表取 `workspace/follow` 的首个 `baseline.value`，其中有 `items`、`archivedSessionIds`、`pinnedSessionIds`。恢复归档直接调用 `workspace/unarchiveSession`，传 `{request:{sessionId}}`。

## 事件订阅

连接 `ws://127.0.0.1:<port>/api/remote.mux`，握手带 `Cookie` 和相应的 HTTP `Origin`。每个文本帧是一个 JSON 对象。以下每行是一帧，服务端示例缩短了 ID、历史和投影。

客户端为每条逻辑流分配唯一 `streamId`。已知会话可以直接打开第三条流。

```jsonl
{"type":"open","streamId":"e","endpoint":"$events","payload":{"args":{}}}
{"type":"open","streamId":"c","endpoint":"session/control","payload":{"args":{}}}
{"type":"open","streamId":"s","endpoint":"session/follow","payload":{"args":{"request":{"address":{"kind":"session","sessionId":"session-a"},"assistantStream":true,"maxMessages":40}}}}
```

服务端按 `streamId` 交错返回，先发各自的首帧，再发增量。

```jsonl
{"type":"item","streamId":"e","value":{"type":"ready","clientId":"p1","host":{"home":"…"}}}
{"type":"item","streamId":"c","value":{"type":"baseline","value":{"projections":{"session-a":{"asOfSeq":2,"values":{}}}}}}
{"type":"item","streamId":"s","value":{"type":"snapshot","header":{"id":"session-a","version":4,"createdAt":1,"isSeeded":false},"cursor":2,"records":[],"hasMore":false,"projections":{"asOfSeq":2,"values":{}},"assistantStream":{"revision":0}}}
{"type":"item","streamId":"s","value":{"type":"event","event":{"type":"session/title","seq":3,"time":2,"data":{"title":"测试","messageSeqs":[],"source":{"kind":"user"}}}}}
{"type":"item","streamId":"s","value":{"type":"assistant-stream","frame":{"type":"chunk","attemptId":"a1","revision":3,"index":1,"time":3,"chunk":{"type":"text-delta","index":0,"text":"你好"}}}}
```

- `session/control` 的基线列出已载入会话。`$events` 的 `emit` 通知（如 `api-session/added`）和 `control` 的 `projection` 可发现新会话。按会话打开被动 `follow`，省略 `activate`。
- 首帧 `snapshot` 给出历史窗口及其截止 `cursor`。重连重新 `open`，仅补发超过本地水位的持久事件。若窗口未覆盖断线区间，以窗口首条序号减一作 `throughSeq`，通过 `session/events` 向前补页，再按序转发。
- 实时 `assistant-stream` 有 `start/chunk/end`，按 `attemptId/index` 标识分片。桌面端转换为 `session/event` 下的 `assistant/chunk`，不占用持久 `seq`。回合结果看 `turn/end`。
- `user/message` 的正文是 `data.content`，按 `data.source.kind="user"` 区分用户输入和注入的上下文。最终回复在 `assistant/message` 的 `data.message.content`，用量在 `data.usage`。
- 取消订阅发送 `{"type":"cancel","streamId":"s"}`。服务端终止为 `{"type":"end","streamId":"s"}` 或 `{"type":"error","streamId":"s","error":{"code":"…","message":"…","details":{}}}`。
- `$events` 的 `waterfall` 携带 `event,eventId,agentId,request`。审批和提问分别为 `approval/request`、`user-questions/request`。用同一代 `clientId` 向 `POST /api/$events/result` 发送标准 RPC，`args` 为 `{clientId,eventId,outcome:{kind:"result",value}}`。审批值为 `"allowed-once"` 或 `"rejected"`，提问值为 `{answers:[{id,selected}]}`。

## 手机网关

手机使用桌面网关独立的 Bearer 令牌和设备标识。会话操作走 `POST /api/rpc`，导出和预设根目录分别使用 `POST /api/action` 的 `session.export` 与 `fs.list`。手机不会获得上游 Harness 的登录 Cookie。

每次打开或重连先用 `POST /api/events/ticket` 换取一次性票，再读取 `GET /api/events?ticket=…` 的 SSE 数据流。网关每 15 秒发送一次注释心跳，另用 `event: upstream` 的布尔值报告上游连接。只有上游就绪时才标为在线。手机在 45 秒未收到任何字节时重连，用 `session.history` 先取 40 条，再以 `beforeSeq` 倒查至断开前的水位。补读最多 8 页，缓存和耗时设有限制，截断时提示显示范围。读取失败保留旧水位供重试。持久事件按 `seq` 去重，实时分片由最终消息校正。

EventHub 在当前托管实例的内存中按 `rpcId` 保留未决审批和提问。仅新建的 SSE 订阅要求补发，机器人和通知订阅不会重复收到提醒。手机用 `POST /api/respond` 回答。解决、取消或实例关闭后移除记录。

## 复测

安装仓库依赖后运行 `node scripts/harness-contract-test.mjs`。可设置 `DSH_DESKTOP_DSH_BIN` 指向该版本的 `lib/bin.js`。脚本优先复用本地安装，找不到时用锁定版本的 npx。追加 `--npx` 可强制验证默认启动路径。测试使用临时目录和本地模拟模型，覆盖交互应答、取消和重启后的会话恢复，退出时停止进程并清理数据。

Windows 实测中，内嵌页面加载 `pluginInventory/list` 时，其他 RPC 可能排队数十秒。列表、历史和模型目录读取默认最多等 120 秒。HTTP 连接重置时，这些只读查询在原期限内最多重试一次。就绪检查仍只用根页面，写操作不会因超时或断连自动重发。
