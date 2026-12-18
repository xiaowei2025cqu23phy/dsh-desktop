/**
 * 模拟手机 PWA 全流程测试:认证 → RPC → 事件流。
 * 用法:node scripts/remote-test.mjs <baseUrl> <token>
 *
 * 这是**集成测试**,需要运行中的桌面端 + 远程访问已启用,故不在 npm test 里
 * (本地门禁只跑不需要外部实例的离线测试)。缺参数时给出可照做的提示,而不是裸异常栈。
 */

const base = process.argv[2] ?? 'http://127.0.0.1:3082'
const token = process.argv[3] ?? ''

if (token === '') {
  console.error('缺少访问令牌 —— 本脚本是集成测试,需要运行中的桌面端。')
  console.error('用法:node scripts/remote-test.mjs <baseUrl> <token>')
  console.error('  令牌与地址在桌面端「设置 → 桌面端 → 手机访问 (PWA)」里查看(地址用那里的局域网 URL)。')
  console.error(`  当前 baseUrl = ${base}`)
  process.exit(2)
}

const headers = {
  'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-dsh-device': 'desktop-remote-test',
}

function rpc(method, payload) {
  return fetch(`${base}/api/rpc`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ method, payload: payload ?? {} }),
  }).then((res) => res.json())
}

async function main() {
  // 1. 静态页面与 info
  const info = await fetch(`${base}/api/info`).then((r) => r.json())
  console.log('1) /api/info ->', JSON.stringify(info))
  const pageRes = await fetch(`${base}/`)
  const page = { status: pageRes.status, type: pageRes.headers.get('content-type'), len: (await pageRes.text()).length }
  console.log('2) GET / ->', JSON.stringify(page))

  // 2. 无 token 401
  const unauthorized = await fetch(`${base}/api/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'models.catalog', payload: {} }),
  })
  console.log('3) 无 token 状态 ->', unauthorized.status, '(期望 401)')

  // 3. 白名单外方法拒绝
  const denied = await rpc('settings.describe', {})
  console.log('4) 白名单外 settings.describe ->', denied.error ?? denied, '(期望 method not allowed)')

  // 4. 合法 RPC
  const catalog = await rpc('models.catalog', {})
  console.log('5) models.catalog ->', catalog.ok ? `${catalog.value.groups.length} 个模型组` : JSON.stringify(catalog.error))

  const wsList = await rpc('workspace.list', {})
  console.log('6) workspace.list ->', wsList.ok ? `${wsList.value.items.length} 个工作区` : JSON.stringify(wsList.error))

  const sessions = await rpc('session.list', {})
  console.log('7) session.list ->', sessions.ok ? `${sessions.value.items.length} 个会话` : JSON.stringify(sessions.error))

  // 5. 事件流(手动 SSE)
  console.log('8) 事件流订阅中(25 秒)…')
  let frames = 0
  const types = new Set()
  const issued = await fetch(`${base}/api/events/ticket`, { method: 'POST', headers, body: '{}' })
  if (!issued.ok) throw new Error(`事件票据 HTTP ${issued.status}`)
  const { ticket } = await issued.json()
  const controller = new AbortController()
  const response = await fetch(`${base}/api/events?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal })
  if (!response.ok) throw new Error(`事件流 HTTP ${response.status}`)
  const esPromise = (async () => {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (!controller.signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let split
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, split)
        buffer = buffer.slice(split + 2)
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
        if (data === '') continue
        frames++
        try {
          const frame = JSON.parse(data)
          if (frame.method === 'session/event') types.add(frame.payload.event.type)
        } catch { /* 忽略 */ }
      }
    }
  })().catch((e) => {
    if (!controller.signal.aborted) console.log('   SSE 错误:', e.message)
  })

  // 6. 创建会话并发送提示(真实任务)
  console.log('9) 创建任务会话…')
  const created = await rpc('session.create', {})
  console.log('   session.create ->', created.ok ? created.value.sessionId : JSON.stringify(created.error))
  if (created.ok) {
    const prompted = await rpc('session.prompt', {
      sessionId: created.value.sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: '请只回复两个字:收到,不要使用任何工具' }],
    })
    console.log('   session.prompt ->', prompted.ok ? '已入队' : JSON.stringify(prompted.error))
  }

  await new Promise((resolve) => setTimeout(resolve, 25000))
  controller.abort()
  await esPromise
  console.log('10) 事件流收到帧数:', frames, '事件类型:', [...types].join(','))

  if (created.ok) {
    const canceled = await rpc('session.cancel', { sessionId: created.value.sessionId })
    console.log('11) session.cancel ->', canceled.ok ? 'ok' : JSON.stringify(canceled.error))
  }
}

main().catch((error) => { console.error('测试失败:', error); process.exit(1) })
