/**
 * 模型管理:通过 harness 协议读取/切换模型。
 *
 * - `llm.listConfigurableProviders` + `models.catalog`:可配置 Provider 目录与模型目录。
 * - `settings.replace('agent-default-model', …)`:设置新会话默认模型(热生效)。
 * - `settings.update('llm-pi-ai', …)` + `credentials.set`:添加自定义 OpenAI 兼容网关。
 * - `llm.discoverModels`:从网关拉取模型清单。
 */

import { HarnessClient } from './client'

export interface ProviderView {
  provider: string
  displayName: string
  settingsNs: string
  settingsPath: string[]
  active: boolean
}

export interface ModelEntry {
  id: string
  name?: string
  description?: string
  contextWindow?: number
  maxTokens?: number
}

/**
 * 根据模型 ID 推断上下文上限。
 *
 * 网关明确返回 contextWindow 时由网关值优先;这里只为「已知模型」给出较准的数字,
 * 认不出的模型返回 `undefined` —— 让 harness 用自带默认值(字段会被 JSON 序列化丢弃)。
 * 给未知模型瞎报一个大数字是有害的:harness 会把它当真实窗口,于是一直不触发压缩,
 * 直到上游直接返回长度错误。
 */
export function inferContextWindow(modelId: string): number | undefined {
  const id = modelId.trim().toLowerCase()
  if (/^gemini-3\.\d+-pro/.test(id)) return 2_000_000
  if (/^gemini-3|^gemini-2/.test(id)) return 1_000_000
  if (/^gemma-/.test(id)) return 128_000
  if (/^gpt-5/.test(id)) return 1_000_000
  if (/^glm-5/.test(id)) return 200_000
  if (/^glm-4/.test(id)) return 128_000
  if (/^qwen3/.test(id)) return 256_000
  if (/^kimi/.test(id)) return 256_000
  if (/^minimax/.test(id)) return 1_000_000
  // DeepSeek 现行型号(deepseek-flash / deepseek-v4-pro 等)为 1M;旧名 deepseek-chat /
  // deepseek-reasoner 为 128K。两者都命中 ^deepseek,统一按 1M 会高估旧型号,故分开判断。
  if (/^deepseek-(chat|reasoner|coder)/.test(id)) return 128_000
  if (/^deepseek/.test(id)) return 1_000_000
  return undefined
}

export interface ModelGroup {
  /** Provider 路由 id(与 llm.listConfigurableProviders 的 provider 对应)。 */
  id: string
  name: string
  models: ModelEntry[]
}

export interface DefaultSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

export interface CustomProviderSpec {
  id: string
  displayName: string
  baseURL: string
  /** pi-ai 协议标识,默认 openai-completions。 */
  api: string
  apiKey: string
  /** 逗号分隔的模型 ID 列表。 */
  models: string
  /** 网关 /models 返回的能力信息,用于保留服务端声明的上下文上限。 */
  modelDetails?: ModelEntry[]
}

/** 常见网关预设,供"添加自定义 Provider"向导使用。 */
export const GATEWAY_PRESETS: Array<{ label: string; baseURL: string; api: string }> = [
  { label: 'DeepSeek 官方(OpenAI 兼容)', baseURL: 'https://api.deepseek.com/v1', api: 'openai-completions' },
  { label: 'OpenAI', baseURL: 'https://api.openai.com/v1', api: 'openai-completions' },
  { label: 'Ollama 本地', baseURL: 'http://127.0.0.1:11434/v1', api: 'openai-completions' },
  { label: '自定义网关', baseURL: '', api: 'openai-completions' },
]

export class ModelManager {
  constructor(private client: () => HarnessClient) {}

  private get(): HarnessClient {
    return this.client()
  }

  async providers(): Promise<ProviderView[]> {
    const list = await this.get().rpc<Array<{
      provider: string
      displayName: string
      settingsNs: string
      settingsPath: string[]
      declared?: boolean
    }>>('llm.listConfigurableProviders')
    return list.map((item) => ({
      provider: item.provider,
      displayName: item.displayName,
      settingsNs: item.settingsNs,
      settingsPath: item.settingsPath ?? [],
      active: item.declared !== false,
    }))
  }

  async models(): Promise<{
    groups: ModelGroup[]
    failures: Array<{ id: string; name: string; message: string }>
    default?: DefaultSelection
  }> {
    return this.get().rpc('models.catalog')
  }

  /** session/selectModel 只作用于一个会话，默认选择由独立的设置命名空间持久化。 */
  async setDefault(provider: string, model: string): Promise<void> {
    await this.get().rpc('settings.replace', { ns: 'agent-default-model', section: { provider, model } })
  }

  /** 添加自定义 Provider(OpenAI 兼容网关)。密钥经 credentials.set 写入。 */
  async addCustomProvider(spec: CustomProviderSpec): Promise<void> {
    const client = this.get()
    const id = spec.id.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      throw new Error('Provider ID 只能包含小写字母、数字和连字符,且不能以连字符开头')
    }
    if (!/^https?:\/\//.test(spec.baseURL.trim())) {
      throw new Error('Base URL 必须以 http:// 或 https:// 开头')
    }
    const apiKeyEnv = spec.apiKey.trim() !== ''
      ? `DSH_DESKTOP_${id.replace(/[^a-z0-9]/g, '_').toUpperCase()}`
      : undefined
    if (apiKeyEnv !== undefined) {
      try {
        await client.rpc('credentials.set', { ref: apiKeyEnv, value: spec.apiKey.trim() })
      } catch (error) {
        throw new Error(`写入密钥失败:${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const models = spec.models
      .split(',')
      .map((model: string) => model.trim())
      .filter((model: string) => model !== '')
    if (models.length === 0) {
      throw new Error('至少填写一个模型 ID(逗号分隔)')
    }
    const details = new Map((spec.modelDetails ?? []).map((model) => [model.id, model]))
    const modelProfiles = models.map((model) => {
      const detail = details.get(model)
      return { id: model, contextWindow: detail?.contextWindow ?? inferContextWindow(model) }
    })
    const profile: Record<string, unknown> = {
      displayName: spec.displayName.trim() || id,
      api: spec.api.trim() || 'openai-completions',
      baseURL: spec.baseURL.trim(),
      models: modelProfiles,
    }
    if (apiKeyEnv !== undefined) profile.apiKeyEnv = apiKeyEnv
    await client.rpc('settings.update', { ns: 'llm-pi-ai', patch: { providers: { [id]: profile } } })
  }

  /** 从网关拉取模型清单(llm.discoverModels)。 */
  async discoverModels(baseURL: string, api: string, apiKey: string): Promise<ModelEntry[]> {
    return this.get().rpc<ModelEntry[]>('llm.discoverModels', {
      settingsNs: 'llm-pi-ai',
      baseURL: baseURL.trim(),
      api: api.trim() || 'openai-completions',
      ...(apiKey.trim() !== '' ? { apiKey: apiKey.trim() } : {}),
    })
  }

  /** 删除一个自定义 Provider(清空 llm-pi-ai.providers.<id>)。 */
  async removeProvider(id: string): Promise<void> {
    await this.get().rpc('settings.mutate', {
      ns: 'llm-pi-ai',
      ops: [{ op: 'unset', path: ['providers', id] }],
    })
  }
}
