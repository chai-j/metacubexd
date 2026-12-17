import type { ConfigObject, ConfigValue } from '@metacubexd/config-editor'
import type { Document } from 'yaml'
import type { RuleInsertPosition, RuleProviderInput } from './types'
import { splitRuleFields } from '@metacubexd/config-editor'
import { isMap, isSeq, parseDocument } from 'yaml'

export class YamlEditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'YamlEditError'
  }
}

export type { RuleInsertPosition } from './types'

function parseEditableDocument(yaml: string): Document.Parsed {
  const doc = parseDocument(yaml, {
    prettyErrors: true,
    uniqueKeys: true,
    merge: true,
  })
  if (doc.errors.length) {
    throw new YamlEditError(doc.errors[0]?.message ?? 'invalid YAML')
  }
  if (!isMap(doc.contents)) {
    throw new YamlEditError('configuration root must be a mapping')
  }
  return doc
}

function readRules(doc: Document.Parsed): string[] {
  const node = doc.get('rules', true)
  if (node === undefined || node === null) return []
  if (isSeq(node)) {
    return node.toJS(doc).map((item: unknown) => String(item))
  }
  return []
}

function writeRules(doc: Document.Parsed, rules: string[]): void {
  doc.set('rules', doc.createNode(rules))
}

function matchIndexBeforeFinal(rules: string[]): number {
  for (let index = rules.length - 1; index >= 0; index--) {
    const line = rules[index]?.trim() ?? ''
    if (!line) continue
    const fields = splitRuleFields(line)
    if (fields[0]?.trim().toUpperCase() === 'MATCH') return index
  }
  return rules.length
}

export function insertRule(
  yaml: string,
  rule: string,
  position: RuleInsertPosition = 'before-match',
): string {
  const line = rule.trim()
  if (!line) throw new YamlEditError('rule must not be empty')
  const doc = parseEditableDocument(yaml)
  const rules = readRules(doc)
  const beforeMatch = matchIndexBeforeFinal(rules)
  if (position === 'top') rules.unshift(line)
  else if (position === 'bottom') rules.push(line)
  else rules.splice(beforeMatch, 0, line)
  writeRules(doc, rules)
  return String(doc)
}

export function setRuleOrder(yaml: string, orderedRules: string[]): string {
  const doc = parseEditableDocument(yaml)
  const current = readRules(doc)
  if (orderedRules.length !== current.length) {
    throw new YamlEditError('rule count changed while editing')
  }
  const remaining = orderedRules.map((rule) => rule.trim())
  writeRules(doc, remaining)
  return String(doc)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Find rule indices that reference a rule-provider by name. Logical rules
 * (AND/OR/NOT) can embed RULE-SET entries, so a syntax-aware
 * `RULE-SET,<name>,...` search is used rather than naive splitting.
 */
export function findRuleProviderRuleIndices(
  rules: string[],
  providerName: string,
): number[] {
  const pattern = new RegExp(
    `(?:^|[,(\\s])RULE-SET\\s*,\\s*${escapeRegExp(providerName)}\\s*(?:,|\\))`,
    'i',
  )
  const indices: number[] = []
  rules.forEach((rule, index) => {
    if (pattern.test(rule)) indices.push(index)
  })
  return indices
}

function normalizeRuleProvider(provider: RuleProviderInput): ConfigObject {
  const normalized: ConfigObject = {
    type: provider.type,
    behavior: provider.behavior,
  }
  if (provider.format) normalized.format = provider.format
  if (provider.type !== 'inline') {
    if (provider.url) normalized.url = provider.url
    if (provider.path) normalized.path = provider.path
    if (provider.interval !== undefined) normalized.interval = provider.interval
    if (provider.proxy) normalized.proxy = provider.proxy
  }
  if (provider.type === 'inline') {
    normalized.payload = [...(provider.payload ?? [])]
  }
  return normalized
}

export function getRuleProviders(yaml: string): Record<string, ConfigObject> {
  const doc = parseEditableDocument(yaml)
  const raw = (doc.toJS() as Record<string, unknown>)['rule-providers']
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw as Record<string, ConfigObject>
}

export function addRuleProvider(
  yaml: string,
  name: string,
  provider: RuleProviderInput,
  options: { rulePolicy?: string; position?: RuleInsertPosition } = {},
): string {
  const cleanName = name.trim()
  if (!cleanName) throw new YamlEditError('provider name must not be empty')
  if (cleanName.includes(',') || /\s/.test(cleanName)) {
    throw new YamlEditError(
      'provider name must not contain commas or whitespace',
    )
  }
  const doc = parseEditableDocument(yaml)
  let providersNode = doc.get('rule-providers', true)
  if (providersNode === undefined || providersNode === null) {
    providersNode = doc.createNode({})
    doc.set('rule-providers', providersNode)
  }
  if (!isMap(providersNode)) {
    throw new YamlEditError('rule-providers must be a mapping')
  }
  if (providersNode.has(cleanName)) {
    throw new YamlEditError(`rule-provider ${cleanName} already exists`)
  }
  providersNode.set(cleanName, doc.createNode(normalizeRuleProvider(provider)))
  if (options.rulePolicy) {
    const rules = readRules(doc)
    const line = `RULE-SET,${cleanName},${options.rulePolicy}`
    const beforeMatch = matchIndexBeforeFinal(rules)
    if (options.position === 'top') rules.unshift(line)
    else if (options.position === 'bottom') rules.push(line)
    else rules.splice(beforeMatch, 0, line)
    writeRules(doc, rules)
  }
  return String(doc)
}

export function updateRuleProviderPayload(
  yaml: string,
  name: string,
  payload: string[],
): string {
  const doc = parseEditableDocument(yaml)
  const providersNode = doc.get('rule-providers', true)
  if (!isMap(providersNode)) {
    throw new YamlEditError('rule-providers must be a mapping')
  }
  const providerNode = providersNode.get(name, true)
  if (!isMap(providerNode)) {
    throw new YamlEditError(
      `rule-provider ${name} was not found or is not inline`,
    )
  }
  if (providerNode.get('type') !== 'inline') {
    throw new YamlEditError('only inline rule-providers can edit their payload')
  }
  providerNode.set('payload', doc.createNode(payload))
  return String(doc)
}

export function deleteRuleProvider(
  yaml: string,
  name: string,
  options: { removeReferencingRules?: boolean } = {},
): { yaml: string; removedRules: number } {
  const doc = parseEditableDocument(yaml)
  const providersNode = doc.get('rule-providers', true)
  if (!isMap(providersNode) || !providersNode.has(name)) {
    throw new YamlEditError(`rule-provider ${name} was not found`)
  }
  providersNode.delete(name)
  let removedRules = 0
  if (options.removeReferencingRules) {
    const rules = readRules(doc)
    const indices = new Set(findRuleProviderRuleIndices(rules, name))
    const next = rules.filter((_, index) => !indices.has(index))
    removedRules = rules.length - next.length
    if (removedRules) writeRules(doc, next)
  }
  return { yaml: String(doc), removedRules }
}

export function addProxyProvider(
  yaml: string,
  name: string,
  provider: Record<string, ConfigValue>,
): string {
  const cleanName = name.trim()
  if (!cleanName) throw new YamlEditError('provider name must not be empty')
  const doc = parseEditableDocument(yaml)
  let providersNode = doc.get('proxy-providers', true)
  if (providersNode === undefined || providersNode === null) {
    providersNode = doc.createNode({})
    doc.set('proxy-providers', providersNode)
  }
  if (!isMap(providersNode)) {
    throw new YamlEditError('proxy-providers must be a mapping')
  }
  if (providersNode.has(cleanName)) {
    throw new YamlEditError(`proxy-provider ${cleanName} already exists`)
  }
  providersNode.set(cleanName, doc.createNode(provider))
  return String(doc)
}

export function getProxyProviderNames(yaml: string): string[] {
  const doc = parseEditableDocument(yaml)
  const node = doc.get('proxy-providers', true)
  if (!isMap(node)) return []
  return node.items.map((item) => String(item.key)).filter(Boolean)
}

export function findProxyProviderGroupReferences(
  yaml: string,
  providerName: string,
): string[] {
  const doc = parseEditableDocument(yaml)
  const groups = doc.get('proxy-groups', true)
  if (!isSeq(groups)) return []
  const references: string[] = []
  groups.items.forEach((item, index) => {
    if (!isMap(item)) return
    const useNode = item.get('use', true)
    if (!isSeq(useNode)) return
    const values = useNode.toJS(doc).map((value: unknown) => String(value))
    if (values.includes(providerName)) {
      references.push(String(item.get('name', true) ?? `#${index}`))
    }
  })
  return references
}

export function deleteProxyProvider(
  yaml: string,
  name: string,
  options: { removeGroupReferences?: boolean } = {},
): { yaml: string; removedGroupReferences: number } {
  const doc = parseEditableDocument(yaml)
  const providers = doc.get('proxy-providers', true)
  if (!isMap(providers) || !providers.has(name)) {
    throw new YamlEditError(`proxy-provider ${name} was not found`)
  }
  providers.delete(name)
  let removedGroupReferences = 0
  if (options.removeGroupReferences) {
    const groups = doc.get('proxy-groups', true)
    if (isSeq(groups)) {
      for (const item of groups.items) {
        if (!isMap(item)) continue
        const useNode = item.get('use', true)
        if (!isSeq(useNode)) continue
        const values: string[] = useNode
          .toJS(doc)
          .map((value: unknown) => String(value))
        if (!values.includes(name)) continue
        removedGroupReferences += 1
        const next = values.filter((value: string) => value !== name)
        if (next.length) item.set('use', doc.createNode(next))
        else item.delete('use')
      }
    }
  }
  return { yaml: String(doc), removedGroupReferences }
}

export function getRuleProviderNames(yaml: string): string[] {
  const doc = parseEditableDocument(yaml)
  const node = doc.get('rule-providers', true)
  if (!isMap(node)) return []
  return node.items.map((item) => String(item.key)).filter(Boolean)
}

export function getRuleProviderNode(
  yaml: string,
  name: string,
): ConfigObject | undefined {
  const doc = parseEditableDocument(yaml)
  const node = doc.get('rule-providers', true)
  if (!isMap(node)) return undefined
  const provider = node.get(name, true)
  if (!isMap(provider)) return undefined
  return provider.toJS(doc) as ConfigObject
}

export function getRules(yaml: string): string[] {
  const doc = parseEditableDocument(yaml)
  return readRules(doc)
}

export function getMihomoWebUiSettings(yaml: string): {
  externalUi?: string
  externalUiUrl?: string
} {
  const doc = parseEditableDocument(yaml)
  const externalUi = doc.get('external-ui')
  const externalUiUrl = doc.get('external-ui-url')
  return {
    externalUi: typeof externalUi === 'string' ? externalUi : undefined,
    externalUiUrl:
      typeof externalUiUrl === 'string' ? externalUiUrl : undefined,
  }
}

export function configureMihomoWebUi(yaml: string, externalUi: string): string {
  const name = externalUi.trim()
  if (!name || name === '.' || name === '..' || !/^[\w.-]+$/.test(name)) {
    throw new YamlEditError(
      'external-ui directory must be a simple folder name (letters, digits, dot, underscore or dash)',
    )
  }
  const doc = parseEditableDocument(yaml)
  doc.set('external-ui', name)
  if (doc.has('external-ui-url')) doc.delete('external-ui-url')
  return String(doc)
}
