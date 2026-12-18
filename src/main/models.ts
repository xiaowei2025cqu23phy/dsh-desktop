/** 顶栏只读模型目录、切换新会话的默认模型。供应商和凭据由 Harness 设置管理。 */
import type { HarnessClient } from './client'

export interface ModelEntry {
  id: string
  name?: string
  description?: string
  contextWindow?: number
  maxTokens?: number
}

export interface ModelGroup {
  id: string
  name: string
  models: ModelEntry[]
}

export interface DefaultSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

export class ModelManager {
  constructor(private client: () => HarnessClient) {}

  async models(): Promise<{
    groups: ModelGroup[]
    failures: Array<{ id: string; name: string; message: string }>
    default?: DefaultSelection
  }> {
    return this.client().rpc('models.catalog')
  }

  /** session/selectModel 只作用于一个会话，默认选择由独立的设置命名空间持久化。 */
  async setDefault(provider: string, model: string): Promise<void> {
    await this.client().rpc('settings.replace', { ns: 'agent-default-model', section: { provider, model } })
  }
}
