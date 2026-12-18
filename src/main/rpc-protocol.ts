/** 固定到 0.3.0-rc.4 的 Typert 参数名。点号只用于桌面端调用，线上始终是斜杠。 */
import { randomUUID } from 'node:crypto'

export const HARNESS_VERSION = '0.3.0-rc.4'
export const HARNESS_COMMAND = `npx --yes @deepseek-ai/dsh@${HARNESS_VERSION} web --port 0 --no-open`

export function toWireMethod(method: string): string {
  const name = method.replace('.', '/')
  switch (name) {
    case 'session/history': return 'session/events'
    case 'llm/models':
    case 'session/models':
    case 'session/modelCatalog':
    case 'host/describe': return 'models/catalog'
    case 'llm/providers': return 'llm/listConfigurableProviders'
    default: return name
  }
}

/** session/list 的参数名确实带下划线。其他方法按生成的 Remote 签名传参。 */
export function toWirePayload(method: string, payload: unknown = {}): { args: Record<string, unknown> } {
  const params = (payload ?? {}) as Record<string, unknown>
  switch (method) {
    case 'session/list':
      return { args: { _request: params } }
    case 'session/control':
    case 'workspace/follow':
    case 'workspace/initializeDefault':
    case 'models/catalog':
    case 'settings/describe':
    case 'llm/listProviders':
    case 'llm/listConfigurableProviders':
      return { args: {} }
    case 'session/prompt': {
      const { requestId } = params
      return { args: { request: {
        mode: 'queue',
        ...params,
        requestId: typeof requestId === 'string' && requestId !== '' ? requestId : randomUUID(),
      } } }
    }
    case 'session/events':
    case 'session/page':
    case 'session/follow':
    case 'session/observeEvent': {
      const { sessionId, ...rest } = params
      const address = rest.address ?? { kind: 'session', sessionId }
      return { args: { request: { ...rest, address } } }
    }
    case 'credentials/describe':
      return { args: { refs: params.refs ?? [] } }
    case 'llm/discoverModels': {
      const { settingsNs = 'llm-pi-ai', ...request } = params
      return { args: { settingsNs, request } }
    }
    default:
      if (/^(session|workspace|skills)\//.test(method)) return { args: { request: params } }
      return { args: params }
  }
}
