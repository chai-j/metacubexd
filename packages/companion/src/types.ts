import type { ConfigValue } from '@metacubexd/config-editor'

export type RuleInsertPosition = 'top' | 'before-match' | 'bottom'

export interface ProxyProviderPreviewInput {
  kind: 'protocol' | 'subscription'
  input: string
}

export interface RuleProviderInput {
  type: 'http' | 'file' | 'inline'
  behavior: 'classical' | 'domain' | 'ipcidr'
  format?: string
  url?: string
  path?: string
  interval?: number
  proxy?: string
  payload?: string[]
  [key: string]: ConfigValue | undefined
}
