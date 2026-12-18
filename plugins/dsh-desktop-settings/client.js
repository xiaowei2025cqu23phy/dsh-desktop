// The web client loads this file as a lazy CJS factory, including in ordinary browsers.
window.__ModuleLoader__.load({
  id: '@dsh-desktop/settings',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const id = 'dsh-desktop-settings'
    const ns = 'dshDesktopSettings'
    const groups = [
      ['personal', ['wallpaper', 'screensaver', 'notifications', 'usage']],
      ['connections', ['remote', 'qq', 'telegram', 'webhook']],
      ['maintenance', ['harness', 'backup', 'diagnostics', 'logs', 'updates']],
    ]
    const zh = {
      title: '桌面端',
      personal: '个性化与提醒',
      connections: '远程访问与机器人',
      maintenance: '服务与维护',
      wallpaper: '外观与壁纸', 'wallpaper.hint': '为主窗口、手机和屏保分别设置壁纸',
      screensaver: '屏保', 'screensaver.hint': '空闲时自动显示壁纸与时钟', 'screensaver.toggle': '启用空闲屏保',
      notifications: '通知与勿扰', 'notifications.hint': '接收审批、提问和任务结果通知', 'notifications.toggle': '启用桌面通知',
      usage: '用量预算', 'usage.hint': '设置费用倍率、每日和每月预算及超限动作',
      remote: '手机访问 (PWA)', 'remote.hint': '在局域网内配对手机，管理设备和访问期限',
      qq: 'QQ 机器人', 'qq.hint': '扫码接入、访问权限与默认工作区',
      telegram: 'Telegram 机器人', 'telegram.hint': '绑定用户 ID，设置对话与主动汇报',
      webhook: 'Webhook 命令端点', 'webhook.hint': '查看本机地址和请求示例',
      harness: 'Harness 服务', 'harness.hint': '设置启动命令、数据目录和工作目录，或重启服务',
      backup: '配置备份与恢复', 'backup.hint': '本地备份，导入或导出脱敏配置',
      diagnostics: '诊断与支持', 'diagnostics.hint': '收集并导出脱敏诊断报告',
      logs: '服务日志', 'logs.hint': '查看启动与运行日志，打开数据目录或导出日志',
      updates: '软件更新', 'updates.hint': '启动时自动检查桌面端更新', 'updates.toggle': '启动时自动检查桌面端更新',
      saveFailed: '更改未保存。请重试，或检查桌面端数据目录是否可写。',
      failed: '操作未完成。按住 Shift 点击顶栏「设置」可直接打开桌面端设置。',
    }
    const en = {
      title: 'Desktop',
      personal: 'Personalization and alerts',
      connections: 'Remote access and bots',
      maintenance: 'Service and maintenance',
      wallpaper: 'Appearance and wallpaper', 'wallpaper.hint': 'Choose backgrounds for the main window, phone and screensaver',
      screensaver: 'Screensaver', 'screensaver.hint': 'Show wallpaper and a clock when idle', 'screensaver.toggle': 'Enable the idle screensaver',
      notifications: 'Notifications and quiet hours', 'notifications.hint': 'Get alerts for approvals, questions and task results', 'notifications.toggle': 'Enable desktop notifications',
      usage: 'Usage budgets', 'usage.hint': 'Set a cost multiplier, daily and monthly limits, and overage actions',
      remote: 'Mobile access (PWA)', 'remote.hint': 'Pair a phone on your network and manage devices and access expiry',
      qq: 'QQ bot', 'qq.hint': 'Connect by QR code, manage access and choose a default workspace',
      telegram: 'Telegram bot', 'telegram.hint': 'Link a user ID and configure chats and status reports',
      webhook: 'Webhook endpoint', 'webhook.hint': 'View the endpoint address and a sample request',
      harness: 'Harness service', 'harness.hint': 'Edit the launch command and directories or restart the service',
      backup: 'Backup and restore', 'backup.hint': 'Back up locally or import and export sanitized preferences',
      diagnostics: 'Diagnostics and support', 'diagnostics.hint': 'Collect and export a sanitized diagnostic report',
      logs: 'Service logs', 'logs.hint': 'View startup and runtime logs, open the data folder or export logs',
      updates: 'Software updates', 'updates.hint': 'Check for desktop updates at startup', 'updates.toggle': 'Check for desktop updates at startup',
      saveFailed: 'Could not save your changes. Try again or check that the desktop data folder is writable.',
      failed: 'Could not complete the action. Shift-click Settings in the top bar to open the desktop controls directly.',
    }

    const styles = `
      .dsh-desktop-settings {
        color: var(--dsw-alias-label-primary);
        display: flex;
        flex-direction: column;
        gap: 24px;
        min-width: 0;
        padding: 8px 0;
      }
      .dsh-desktop-settings h2 { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; }
      .dsh-desktop-settings h3 { margin: 0 0 10px; font-size: 13px; line-height: 22px; font-weight: 500; }
      .dsh-desktop-settings .dds-card {
        border: .5px solid var(--dsw-alias-settings-card-stroke);
        border-radius: 16px;
        padding: 0 16px;
        background: linear-gradient(125deg,
          color-mix(in srgb, var(--dsw-alias-state-business-primary) 5%, transparent), transparent 65%),
          color-mix(in srgb, var(--dsw-alias-settings-card-fill) 92%, transparent);
        backdrop-filter: blur(12px);
      }
      .dsh-desktop-settings .dds-row {
        display: flex; gap: 16px; align-items: center; position: relative;
        padding: 13px 0;
      }
      .dsh-desktop-settings .dds-row + .dds-row { border-top: .5px solid var(--dsw-alias-border-l2); }
      .dsh-desktop-settings button {
        font: inherit; color: inherit; text-align: left; padding: 0;
        background: transparent; border: 0; cursor: pointer;
      }
      .dsh-desktop-settings .dds-open { flex: 1; min-width: 0; font-size: 14px; line-height: 20px; }
      .dsh-desktop-settings .dds-open::after { content: ''; position: absolute; inset: 2px -10px; border-radius: 10px; }
      .dsh-desktop-settings .dds-open:hover::after { background: color-mix(in srgb, currentColor 5%, transparent); }
      .dsh-desktop-settings .dds-open:focus-visible { outline: none; }
      .dsh-desktop-settings .dds-open:focus-visible::after, .dsh-desktop-settings .dds-toggle:focus-visible {
        outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px;
      }
      .dsh-desktop-settings .dds-hint {
        display: block; margin-top: 3px; color: var(--dsw-alias-label-secondary);
        font-size: 12px; line-height: 18px;
      }
      .dsh-desktop-settings .dds-arrow { flex: none; color: var(--dsw-alias-label-secondary); pointer-events: none; }
      .dsh-desktop-settings .dds-toggle {
        flex: none; position: relative; width: 36px; height: 20px; border-radius: 20px;
        padding: 2px; background: var(--dsw-alias-border-l3);
      }
      .dsh-desktop-settings .dds-toggle::before {
        content: ''; display: block; width: 16px; height: 16px; border-radius: 50%;
        background: var(--dsw-alias-switch-thumb);
      }
      .dsh-desktop-settings .dds-toggle[aria-checked=true] { background: var(--dsw-alias-brand-primary); }
      .dsh-desktop-settings .dds-toggle[aria-checked=true]::before {
        transform: translateX(16px); background: var(--dsw-alias-label-primary-foreground);
      }
      .dsh-desktop-settings .dds-toggle:disabled { opacity: .5; cursor: default; }
      .dsh-desktop-settings [role=alert] {
        position: sticky; top: 0; z-index: 1; padding: 10px; border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l3);
        font-size: 13px; line-height: 20px;
      }
    `

    function DesktopIcon({ size }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 20 20', 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
      }, h('rect', { x: 1.5, y: 3, width: 17, height: 11, rx: 2.2 }),
      h('path', { d: 'M10 14v3m-3.5 0h7' }))
    }

    function DesktopSection({ t }) {
      const bridge = window.dshDesktopSettings
      const prefix = React.useId()
      const [state, setState] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const revision = React.useRef(0)

      // The native drawer can edit the same controls. Refresh on return without polling.
      React.useEffect(() => {
        const refresh = async () => {
          const next = ++revision.current
          try {
            const value = await bridge.read()
            if (next === revision.current) {
              setState(value)
              setError(null)
            }
          } catch {
            if (next === revision.current) setError('failed')
          }
        }
        void refresh()
        const unsubscribe = bridge.onRefresh(refresh)
        return () => {
          revision.current++
          unsubscribe()
        }
      }, [bridge])

      async function toggle(key) {
        setBusy(true)
        setError(null)
        try {
          const value = await bridge.setEnabled(key, !state[key])
          revision.current++
          setState(value)
        } catch {
          setError('saveFailed')
        } finally {
          setBusy(false)
        }
      }

      async function open(key) {
        setError(null)
        try { await bridge.open(key) } catch { setError('failed') }
      }

      function row(key) {
        return h('div', { className: 'dds-row', key },
          h('button', { type: 'button', className: 'dds-open', onClick: () => open(key) },
            t(key), h('span', { className: 'dds-hint' }, t(key + '.hint'))),
          typeof state[key] === 'boolean' && h('button', {
            type: 'button', role: 'switch', className: 'dds-toggle', disabled: busy,
            'aria-label': t(key + '.toggle'), 'aria-checked': state[key], onClick: () => toggle(key),
          }),
          h('svg', { className: 'dds-arrow', width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
            h('path', { d: 'M6 3.5 10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' })))
      }

      return h('div', { className: 'dsh-desktop-settings' },
        h('style', null, styles),
        h('h2', null, t('title')),
        error && h('div', { role: 'alert' }, t(error)),
        groups.map(([key, items]) => h('section', { key, 'aria-labelledby': prefix + key },
          h('h3', { id: prefix + key }, t(key)),
          h('div', { className: 'dds-card' }, items.map(row)))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const bridge = window.dshDesktopSettings
        if (bridge?.version !== 1) return
        ctx.effect(() => ctx.locale.register(ns, { zh, en }), 'desktop settings translations')
        const t = ctx.locale.bind(ns)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id, order: 1000, label: () => t('title'), locale: ns,
        }, DesktopSection))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id,
        }, DesktopIcon))

        // rc.4 shares one shell store between Settings and its keyboard shortcut.
        // Missing shell/section (e.g. during reconnect) tells the toolbar to fall back.
        ctx.effect(() => bridge.onNavigate((target) => {
          const section = target === 'models' ? 'models' : id
          if (!ctx.slots.entriesOfSlot('settings.section').some(entry => entry.options.id === section)) return false
          const shell = ctx.slots.entriesOfSlot('sidebar.settings')[0]?.store?.create?.()
          if (typeof shell?.actions?.openSection !== 'function') return false
          shell.actions.openSection(section)
          return true
        }), 'desktop settings navigation')
      },
    }
  },
})
