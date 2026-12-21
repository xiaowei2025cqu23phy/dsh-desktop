/** 两套手机测试共用同一个隔离浏览器和触控目标检查。 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function until(label, test, timeout = 10000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await test()) return
    await delay(50)
  }
  throw new Error('等待超时，' + label)
}

export function openPhone(BrowserWindow, timeout = 10000) {
  const win = new BrowserWindow({
    show: false, frame: false, useContentSize: true, width: 390, height: 844,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  const wc = win.webContents
  const failures = []
  const downloads = []
  wc.session.on('will-download', (e, item) => { downloads.push(item.getFilename()); e.preventDefault() })
  wc.on('console-message', details => {
    if (/uncaught|unhandled|content security policy.*refused/i.test(details.message)) failures.push(details.message.slice(0, 250))
  })
  const js = code => wc.executeJavaScript(`(() => {const q = s => document.querySelector(s); return (${code})})()`, true)
  const click = async sel => {
    // 检查触控目标，避免 .click() 绕过遮挡、屏幕外元素和 disabled。
    const position = await js(`(() => {
      const el = q(${JSON.stringify(sel)})
      if (!el || el.disabled || !el.getClientRects().length) return '不可见或已禁用'
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const rect = el.getBoundingClientRect()
      const x = Math.round(rect.left + rect.width / 2)
      const y = Math.round(rect.top + rect.height / 2)
      const hit = document.elementFromPoint(x, y)
      if (!el.contains(hit)) return hit?.id || hit?.tagName || '超出视口'
      return { x, y }
    })()`)
    if (typeof position === 'string') assert.fail(sel + ' 无法点击，' + position)
    await js(`q(${JSON.stringify(sel)}).click()`)
  }
  const fill = (sel, value) => js(`(() => {
    const el = q(${JSON.stringify(sel)})
    el.value = ${JSON.stringify(value)}
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })()`)
  const wait = code => until(code, () => js(code), timeout)
  const resize = async (w, h) => {
    win.setContentSize(w, h)
    await wait(`innerWidth === ${w} && innerHeight === ${h}`)
    await delay(150)
  }
  const capture = async name => {
    const folder = process.env.DSH_TEST_SCREENSHOTS
    // 隐藏窗口只在合成帧到来后更新像素。等待布局和弹层动画，避免截到上一步。
    await js('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))')
    await js("Promise.all(document.getAnimations().filter(a => a.animationName === 'rise').map(a => a.finished.catch(() => {}))).then(() => true)")
    await delay(160)
    const overflow = await js(`[document.documentElement, ...document.querySelectorAll('#view-main, #view-connect, #sessions, #conversation, #workspace-list, #chat-stream, #composer, .sheet-body')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.tagName)`)
    assert.deepEqual(overflow, [], name + ' 横向溢出')
    if (folder) {
      mkdirSync(folder, { recursive: true })
      await wc.capturePage()
      await delay(110)
      writeFileSync(join(folder, name + '.png'), (await wc.capturePage()).toPNG())
    }
  }
  return { win, wc, downloads, failures, js, click, fill, wait, resize, capture }
}

/** 使用真实 Harness、真实网关和本机模拟模型验证从页面到回合结束的完整链路。 */
export async function exerciseLivePhone(BrowserWindow, { origin, token, title, gateway, reply, restart }) {
  const { win, wc, wait, js, click, fill, failures } = openPhone(BrowserWindow, 120000)
  const ready = "q('#view-main').classList.contains('in-chat') && !q('#btn-chat-model').disabled && !q('#sheet').open"
  const send = async text => {
    await fill('#chat-input', text)
    await wait("!q('#btn-chat-send').disabled")
    await click('#btn-chat-send')
    await wait("q('#chat-input').value === ''")
  }
  try {
    await win.loadURL(origin + '/?server=' + encodeURIComponent(origin) + '&token=' + encodeURIComponent(token))
    await wait("!q('#view-connect').hidden && !q('#remember').checked && !!q('#conn-token').value")
    await click('#btn-connect')
    await wait("q('#view-main').dataset.link === 'online' && !!q('.session-row')")
    assert.equal(await js("localStorage.getItem('dsh-token')"), null)
    assert.equal(wc.getURL(), origin + '/')
    await fill('#session-search', title)
    await wait("!!q('.session-row')")
    assert.equal(await js("q('.session-title').textContent"), title)
    await click('.session-row')
    await wait(ready)
    assert.ok(await js("q('#messages').innerText.includes('hello contract')"))
    assert.ok(await js("q('.msg-user').textContent.includes('contract')"))
    const before = await js("document.querySelectorAll('.msg-assistant').length")
    await click('#btn-chat-model')
    await wait("!!q('#model-list button[aria-pressed=true]')")
    await click('#model-list button[aria-pressed=true]')
    await wait(ready)
    console.log('✓ 真实 rc.4 手机页面登录、搜索、历史与选模')

    reply('question')
    await send('手机提问')
    await wait("!!q('.question')")
    assert.ok(await js("q('.question').innerText.includes('Test?')"))
    gateway.disconnect()
    await wait("q('#view-main').dataset.link === 'retrying'")
    await wait(ready + " && q('#view-main').dataset.link === 'online' && !!q('.question')")
    assert.equal(await js("document.querySelectorAll('.question').length"), 1)
    await click('.question input[type=radio]')
    await click('.question button')
    await wait(`document.querySelectorAll('.msg-assistant').length > ${before} && !q('.question') && q('#btn-chat-stop').hidden`)
    console.log('✓ 真实 rc.4 手机提问、断线恢复、提交答案与回合结束')

    await click('#btn-menu')
    await wait("!q('#view-main').classList.contains('in-chat')")
    await click('#btn-new-session')
    await wait("q('#sheet').open && !q('#btn-newsess-create').disabled")
    assert.ok(await js("q('#newsess-workspace').options.length >= 2"))
    await fill('#newsess-workspace', '0')
    await click('#btn-newsess-create')
    await wait(ready)
    reply('hold')
    await send('新建后停止')
    await wait("q('.streaming')?.innerText.includes('hello')")
    await click('#btn-chat-stop')
    await wait("q('#messages').innerText.includes('已停止生成') && q('#btn-chat-stop').hidden")
    assert.deepEqual(failures, [])
    console.log('✓ 真实 rc.4 手机新建工作区对话、显示流式增量与停止')
    await fill('#chat-input', '重启时保留输入')
    const stream = [...gateway.activeSse][0]
    await restart(async () => {
      await wait("q('#view-main').dataset.link === 'upstream' && q('#btn-chat-send').disabled")
      assert.ok(gateway.activeSse.has(stream))
    })
    await wait(ready + " && q('#view-main').dataset.link === 'online' && !q('#btn-chat-send').disabled")
    assert.equal(await js("q('#chat-input').value"), '重启时保留输入')
    assert.equal(await js("document.querySelectorAll('.question, .approval').length"), 0)
    assert.ok(gateway.activeSse.has(stream))
    assert.deepEqual(failures, [])
    console.log('✓ 真实 rc.4 独立重启时手机保持网关连接、暂停发送并恢复草稿')
  } catch (error) {
    console.error(await js("document.body.innerText.slice(-650)").catch(() => '无可用页面'))
    throw error
  } finally {
    win.destroy()
  }
}
