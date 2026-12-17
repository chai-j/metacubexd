import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  addProxyProvider,
  addRuleProvider,
  configureMihomoWebUi,
  deleteProxyProvider,
  deleteRuleProvider,
  findProxyProviderGroupReferences,
  findRuleProviderRuleIndices,
  getMihomoWebUiSettings,
  getProxyProviderNames,
  getRuleProviderNames,
  getRuleProviders,
  getRules,
  insertRule,
  setRuleOrder,
  updateRuleProviderPayload,
  YamlEditError,
} from './yaml-edit'

const baseYaml = `# user config
x-common:
  rule-domain: &RD
    type: http
    format: mrs
    behavior: domain
    interval: 86400
    proxy: 手动选择
  proxy-provider: &PP
    type: http
    interval: 86400

proxy-providers:
  existing:
    <<: *PP
    url: https://example.test/sub
    path: proxies/existing.yaml

rule-providers:
  Apple:
    <<: *RD
    url: https://example.test/apple.mrs
  Custom:
    type: inline
    behavior: classical
    payload:
      - DOMAIN,old.example
      - DOMAIN-SUFFIX,keep.example

rules:
  - DOMAIN-SUFFIX,google.com,PROXY
  - AND,((NETWORK,UDP),(RULE-SET,Apple,no-resolve)),REJECT
  - RULE-SET,Custom,DIRECT
  - MATCH,DIRECT
`

describe('yaml-edit', () => {
  it('inserts a rule before MATCH while preserving the rest of the file', () => {
    const next = insertRule(
      baseYaml,
      'DOMAIN-KEYWORD,chatgpt,AI',
      'before-match',
    )
    expect(getRules(next)).toEqual([
      'DOMAIN-SUFFIX,google.com,PROXY',
      'AND,((NETWORK,UDP),(RULE-SET,Apple,no-resolve)),REJECT',
      'RULE-SET,Custom,DIRECT',
      'DOMAIN-KEYWORD,chatgpt,AI',
      'MATCH,DIRECT',
    ])
    expect(next).toContain('<<: *RD')
    expect(next).toContain('  existing:\n    <<: *PP')
    expect(next).toContain('# user config')
  })

  it('reorders rules and rejects a changed count', () => {
    const rules = getRules(baseYaml)
    const reversed = [...rules].reverse()
    expect(getRules(setRuleOrder(baseYaml, reversed))).toEqual(reversed)
    expect(() => setRuleOrder(baseYaml, ['MATCH,DIRECT'])).toThrow(
      YamlEditError,
    )
  })

  it('adds a rule-provider without rewriting existing anchors', () => {
    const next = addRuleProvider(
      baseYaml,
      'MyRules',
      {
        type: 'inline',
        behavior: 'classical',
        payload: ['DOMAIN-SUFFIX,example.org'],
      },
      { rulePolicy: 'DIRECT' },
    )
    expect(getRuleProviderNames(next)).toEqual(['Apple', 'Custom', 'MyRules'])
    expect(getRuleProviders(next).MyRules).toEqual({
      type: 'inline',
      behavior: 'classical',
      payload: ['DOMAIN-SUFFIX,example.org'],
    })
    expect(getRules(next)).toContain('RULE-SET,MyRules,DIRECT')
    expect(getRules(next).at(-1)).toBe('MATCH,DIRECT')
    expect(next).toContain('<<: *RD')
  })

  it('adds http/file providers with normalized fields and rejects duplicates', () => {
    const next = addRuleProvider(baseYaml, 'Remote', {
      type: 'http',
      behavior: 'ipcidr',
      format: 'mrs',
      url: 'https://example.test/ip.mrs',
      path: 'rules/ip.mrs',
      interval: 3600,
      proxy: 'DIRECT',
    })
    expect(getRuleProviders(next).Remote).toEqual({
      type: 'http',
      behavior: 'ipcidr',
      format: 'mrs',
      url: 'https://example.test/ip.mrs',
      path: 'rules/ip.mrs',
      interval: 3600,
      proxy: 'DIRECT',
    })
    expect(() =>
      addRuleProvider(next, 'Remote', {
        type: 'inline',
        behavior: 'classical',
        payload: ['DOMAIN,a.test'],
      }),
    ).toThrow(YamlEditError)
  })

  it('deletes a rule-provider and reports/removes referencing rules', () => {
    expect(findRuleProviderRuleIndices(getRules(baseYaml), 'Apple')).toEqual([
      1,
    ])
    expect(findRuleProviderRuleIndices(getRules(baseYaml), 'Custom')).toEqual([
      2,
    ])
    expect(findRuleProviderRuleIndices(getRules(baseYaml), 'Missing')).toEqual(
      [],
    )

    const withoutProvider = deleteRuleProvider(baseYaml, 'Apple')
    expect(getRuleProviderNames(withoutProvider.yaml)).toEqual(['Custom'])
    expect(getRules(withoutProvider.yaml)).toContain(
      'AND,((NETWORK,UDP),(RULE-SET,Apple,no-resolve)),REJECT',
    )
    expect(withoutProvider.removedRules).toBe(0)

    const removed = deleteRuleProvider(baseYaml, 'Apple', {
      removeReferencingRules: true,
    })
    expect(removed.removedRules).toBe(1)
    expect(getRules(removed.yaml).some((rule) => rule.includes('Apple'))).toBe(
      false,
    )
    // Existing anchors on untouched entries are still intact.
    expect(removed.yaml).toContain('<<: *PP')
  })

  it('updates only inline provider payloads', () => {
    const next = updateRuleProviderPayload(baseYaml, 'Custom', [
      'DOMAIN,new.example',
    ])
    expect(getRuleProviders(next).Custom).toEqual({
      type: 'inline',
      behavior: 'classical',
      payload: ['DOMAIN,new.example'],
    })
    expect(() =>
      updateRuleProviderPayload(baseYaml, 'Apple', ['DOMAIN,a.test']),
    ).toThrow(YamlEditError)
  })

  it('adds a proxy-provider without rewriting existing entries and keeps anchors', () => {
    const next = addProxyProvider(baseYaml, 'new-sub', {
      type: 'http',
      url: 'http://127.0.0.1:8099/convert',
      path: 'proxies/new.yaml',
      interval: 86400,
    })
    const parsed = parse(next, { merge: true }) as {
      'proxy-providers': Record<string, Record<string, unknown>>
    }
    expect(Object.keys(parsed['proxy-providers'])).toEqual([
      'existing',
      'new-sub',
    ])
    expect(parsed['proxy-providers'].existing?.type).toBe('http')
    expect(parsed['proxy-providers']['new-sub']).toMatchObject({
      type: 'http',
      interval: 86400,
    })
    expect(next).toContain('<<: *PP')
  })

  it('deletes a proxy-provider while keeping anchors and optionally cleaning group references', () => {
    const withGroups = `${baseYaml}proxy-groups:
  - name: Auto
    type: url-test
    use:
      - existing
      - other
  - name: OnlyProvider
    type: select
    use:
      - existing
  - name: Plain
    type: select
    proxies:
      - DIRECT
`
    expect(findProxyProviderGroupReferences(withGroups, 'existing')).toEqual([
      'Auto',
      'OnlyProvider',
    ])
    expect(findProxyProviderGroupReferences(withGroups, 'missing')).toEqual([])

    const deleted = deleteProxyProvider(withGroups, 'existing', {
      removeGroupReferences: true,
    })
    expect(getProxyProviderNames(deleted.yaml)).toEqual([])
    expect(deleted.removedGroupReferences).toBe(2)
    const parsed = parse(deleted.yaml) as {
      'proxy-groups': Array<Record<string, unknown>>
    }
    expect(parsed['proxy-groups'][0]?.use).toEqual(['other'])
    expect(parsed['proxy-groups'][1]?.use).toBeUndefined()
    expect(parsed['proxy-groups'][2]?.proxies).toEqual(['DIRECT'])
    expect(deleted.yaml).toContain('<<: *RD')
    expect(() => deleteProxyProvider(withGroups, 'missing')).toThrow(
      YamlEditError,
    )
  })

  it('configures external-ui and removes external-ui-url while preserving the rest', () => {
    const withUi = `external-ui: ui
external-ui-url: https://example.test/ui.tgz
rules:
  - MATCH,DIRECT
`
    expect(getMihomoWebUiSettings(withUi)).toEqual({
      externalUi: 'ui',
      externalUiUrl: 'https://example.test/ui.tgz',
    })
    const next = configureMihomoWebUi(withUi, 'ui-fork')
    expect(getMihomoWebUiSettings(next)).toEqual({
      externalUi: 'ui-fork',
      externalUiUrl: undefined,
    })
    expect(next).toContain('rules:')
    expect(next).not.toContain('external-ui-url')
    expect(() => configureMihomoWebUi(withUi, '../escape')).toThrow(
      YamlEditError,
    )
  })
})
