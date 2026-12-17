import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hashConfigValue } from '@metacubexd/config-editor'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import {
  HostedApplyError,
  HostedConfigError,
  HostedConfigService,
  HostedConflictError,
  HostedValidationError,
} from './hosted-config'
import { MihomoApi } from './mihomo-api'

const baseYaml = `secret: test-secret
external-controller: 0.0.0.0:9090
proxies: []
proxy-groups:
  - name: PROXY
    type: select
    proxies:
      - DIRECT
rule-providers:
  Apple:
    type: inline
    behavior: classical
    payload:
      - DOMAIN,apple.example
rules:
  - RULE-SET,Apple,DIRECT
  - MATCH,PROXY
`

const dirs: string[] = []

async function setup(
  options: {
    yaml?: string
    fetchImpl?: (url: URL, init?: RequestInit) => Promise<Response> | Response
    uiDist?: string
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'mcxd-companion-'))
  dirs.push(dir)
  const configPath = join(dir, 'config.yaml')
  await writeFile(configPath, options.yaml ?? baseYaml, 'utf8')
  const fetchImpl = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      if (options.fetchImpl) return options.fetchImpl(url, init)
      if (url.pathname === '/version') {
        return new Response(JSON.stringify({ version: '1.19.35' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 204 })
    },
  ) as unknown as typeof fetch
  const api = new MihomoApi({
    baseUrl: 'http://127.0.0.1:9090',
    secret: 'test-secret',
    fetch: fetchImpl,
  })
  const service = new HostedConfigService({
    configPath,
    homeDir: dir,
    backupDir: join(dir, 'backups'),
    api,
    publicBaseUrl: 'http://127.0.0.1:8099',
    fetch: fetchImpl,
    uiDist: options.uiDist,
  })
  return {
    dir,
    configPath,
    service,
    fetchMock: fetchImpl as unknown as ReturnType<typeof vi.fn>,
  }
}

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  )
})

describe('hosted config service', () => {
  it('opens a profile-editor snapshot for the active config file', async () => {
    const { service, configPath } = await setup()
    const snapshot = await service.openSnapshot()
    expect(snapshot.profile).toMatchObject({
      id: 'hosted-config',
      name: 'config.yaml',
      type: 'local',
      active: true,
    })
    expect(snapshot.editableYaml).toBe(await readFile(configPath, 'utf8'))
    expect(snapshot.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      [],
    )
  })

  it('applyPatch writes the YAML, backs up the old file, and reloads mihomo', async () => {
    const { service, configPath, fetchMock } = await setup()
    const snapshot = await service.openSnapshot()
    const result = await service.applyPatch({
      version: 1,
      baseRevision: snapshot.revision,
      operations: [
        {
          op: 'set',
          target: { path: ['rules'] },
          expectedHash: hashConfigValue(
            (parse(baseYaml) as { rules: unknown }).rules,
          ),
          value: ['DOMAIN-SUFFIX,example.com,PROXY', 'MATCH,PROXY'],
        },
      ],
    })
    expect(result.activeId).toBe('hosted-config')
    expect(result.kernel.status).toBe('running')
    expect(await readFile(configPath, 'utf8')).toContain(
      'DOMAIN-SUFFIX,example.com,PROXY',
    )
    const reloadCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/configs?force=true') &&
        (init as RequestInit | undefined)?.method === 'PUT',
    )
    expect(reloadCalls).toHaveLength(1)
    expect(result.revision).not.toBe(snapshot.revision)
  })

  it('restores the previous config when mihomo reload fails', async () => {
    let reloadAttempts = 0
    const { service, configPath } = await setup({
      fetchImpl: (url) => {
        if (url.pathname === '/version') {
          return new Response(JSON.stringify({ version: '1.19.35' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.pathname === '/configs') {
          reloadAttempts += 1
          if (reloadAttempts === 1) {
            return new Response('bad config', { status: 400 })
          }
          return new Response(null, { status: 204 })
        }
        return new Response(null, { status: 204 })
      },
    })
    const before = await readFile(configPath, 'utf8')
    await expect(
      service.addRule({ rule: 'DOMAIN,new.example,DIRECT' }),
    ).rejects.toBeInstanceOf(HostedApplyError)
    expect(await readFile(configPath, 'utf8')).toBe(before)
    expect(reloadAttempts).toBe(2)
  })

  it('adds a rule before MATCH and rejects invalid rules', async () => {
    const { service, configPath } = await setup()
    const result = await service.addRule({
      rule: 'DOMAIN-KEYWORD,chatgpt,PROXY',
      position: 'before-match',
    })
    expect(result.rules).toEqual([
      'RULE-SET,Apple,DIRECT',
      'DOMAIN-KEYWORD,chatgpt,PROXY',
      'MATCH,PROXY',
    ])
    expect(await readFile(configPath, 'utf8')).toContain(
      'DOMAIN-KEYWORD,chatgpt,PROXY',
    )
    await expect(
      service.addRule({ rule: 'not a rule' }),
    ).rejects.toBeInstanceOf(HostedConfigError)
  })

  it('reorders rules through setRuleOrder', async () => {
    const { service, configPath } = await setup()
    const result = await service.setRuleOrder([
      'MATCH,PROXY',
      'RULE-SET,Apple,DIRECT',
    ])
    expect(
      (parse(await readFile(configPath, 'utf8')) as { rules: string[] }).rules,
    ).toEqual(result.rules)
  })

  it('adds an inline rule-provider and optional RULE-SET rule', async () => {
    const { service } = await setup()
    const result = await service.addRuleProvider({
      name: 'MyRules',
      provider: {
        type: 'inline',
        behavior: 'classical',
        payload: ['DOMAIN-SUFFIX,example.org'],
      },
      rulePolicy: 'PROXY',
    })
    expect(result.provider).toMatchObject({
      type: 'inline',
      behavior: 'classical',
      payload: ['DOMAIN-SUFFIX,example.org'],
    })
    expect(result.rules).toContain('RULE-SET,MyRules,PROXY')
  })

  it('requires confirmation before deleting a referenced rule-provider', async () => {
    const { service } = await setup()
    await expect(service.deleteRuleProvider('Apple')).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'rule-provider-in-use', count: 1 },
    })
    const result = await service.deleteRuleProvider('Apple', {
      removeReferencingRules: true,
    })
    expect(result.removedRules).toBe(1)
    expect(result.rules).toEqual(['MATCH,PROXY'])
  })

  it('rejects changes that introduce new validation errors', async () => {
    const { service } = await setup()
    await expect(
      service.addRule({ rule: 'RULE-SET,Missing,DIRECT' }),
    ).rejects.toBeInstanceOf(HostedValidationError)
  })

  it('adds a protocol proxy-provider by writing a local provider file', async () => {
    const { service, configPath, dir } = await setup()
    const result = await service.addProxyProvider({
      kind: 'protocol',
      name: 'my-node',
      input: 'trojan://p%40ss@example.com:443?sni=example.com#my-node',
    })
    expect(result.provider).toMatchObject({
      type: 'file',
      path: expect.stringMatching(/^proxies\/my-node-.*\.yaml$/),
    })
    expect(result.proxyCount).toBe(1)
    const providerFile = await readFile(
      join(dir, result.provider.path as string),
      'utf8',
    )
    expect(
      (parse(providerFile) as { proxies: Array<Record<string, unknown>> })
        .proxies[0],
    ).toMatchObject({
      name: 'my-node',
      type: 'trojan',
      server: 'example.com',
      port: 443,
    })
    expect(await readFile(configPath, 'utf8')).toContain('my-node:')
  })

  it('previews a protocol link and reports errors for invalid input', async () => {
    const { service } = await setup()
    const preview = await service.previewProxyProvider({
      kind: 'protocol',
      input: 'trojan://pass@example.com:443#node',
    })
    expect(preview.total).toBe(1)
    expect(preview.proxies[0]).toMatchObject({ type: 'trojan', name: 'node' })
    await expect(
      service.previewProxyProvider({ kind: 'protocol', input: 'bad://x' }),
    ).rejects.toBeInstanceOf(HostedConfigError)
  })

  it('adds a subscription provider pointing at the companion converter', async () => {
    const subscription = 'trojan://pass@sub.example:443#sub-node\n'
    const fetchImpl = (url: URL) => {
      if (url.hostname === 'provider.example') {
        return new Response(subscription, { status: 200 })
      }
      if (url.pathname === '/version') {
        return new Response(JSON.stringify({ version: '1.19.35' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 204 })
    }
    const { service, configPath, fetchMock } = await setup({ fetchImpl })
    const result = await service.addProxyProvider({
      kind: 'subscription',
      name: 'sub',
      input: 'https://provider.example/subscription',
    })
    expect(result.proxyCount).toBe(1)
    expect(result.provider).toMatchObject({
      type: 'http',
      interval: 86400,
      path: expect.stringMatching(/^proxies\/sub-.*\.yaml$/),
    })
    expect(String(result.provider.url)).toContain(
      'http://127.0.0.1:8099/api/control/hosted/subscriptions/convert?url=',
    )
    const yaml = await readFile(configPath, 'utf8')
    expect(yaml).toContain(
      'http://127.0.0.1:8099/api/control/hosted/subscriptions/convert',
    )
    const converted = await service.convertSubscription(
      'https://provider.example/subscription',
    )
    expect(
      (parse(converted) as { proxies: Array<Record<string, unknown>> })
        .proxies[0],
    ).toMatchObject({
      name: 'sub-node',
      type: 'trojan',
    })
    const subscriptionFetches = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith('https://provider.example/'),
    )
    expect(subscriptionFetches).toHaveLength(2)
  })

  it('rejects duplicate provider names', async () => {
    const { service } = await setup({
      yaml: `${baseYaml}proxy-providers:\n  existing:\n    type: file\n    path: a.yaml\n`,
    })
    await expect(
      service.addProxyProvider({
        kind: 'protocol',
        name: 'existing',
        input: 'trojan://pass@example.com:443#node',
      }),
    ).rejects.toBeInstanceOf(HostedConflictError)
  })

  it('keeps existing anchors when adding a proxy-provider', async () => {
    const anchorYaml = `x-common:
  provider: &P
    type: http
    interval: 86400
proxy-providers:
  old:
    <<: *P
    url: https://example.test/old
    path: proxies/old.yaml
rules:
  - MATCH,DIRECT
`
    const { service, configPath } = await setup({ yaml: anchorYaml })
    await service.addProxyProvider({
      kind: 'protocol',
      name: 'new',
      input: 'trojan://pass@example.com:443#node',
    })
    const raw = await readFile(configPath, 'utf8')
    expect(raw).toContain('<<: *P')
    expect(raw).toContain('new:')
  })

  it('deletes a proxy-provider and guards group references unless confirmed', async () => {
    const yaml = `secret: test-secret
external-controller: 0.0.0.0:9090
proxy-providers:
  in-use:
    type: http
    url: https://example.test/sub
    path: proxies/in-use.yaml
  unused:
    type: file
    path: proxies/unused.yaml
proxy-groups:
  - name: Auto
    type: url-test
    use:
      - in-use
rules:
  - MATCH,Auto
`
    const { service, configPath } = await setup({ yaml })
    await expect(service.deleteProxyProvider('in-use')).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'proxy-provider-in-use', count: 1 },
    })
    const deleted = await service.deleteProxyProvider('in-use', {
      removeGroupReferences: true,
    })
    expect(deleted.removedGroupReferences).toBe(1)
    const parsed = parse(await readFile(configPath, 'utf8')) as {
      'proxy-providers': Record<string, unknown>
      'proxy-groups': Array<Record<string, unknown>>
    }
    expect(Object.keys(parsed['proxy-providers'])).toEqual(['unused'])
    expect(parsed['proxy-groups'][0]?.use).toBeUndefined()

    const removedUnused = await service.deleteProxyProvider('unused')
    expect(removedUnused.removedGroupReferences).toBe(0)
    await expect(service.deleteProxyProvider('missing')).rejects.toMatchObject({
      statusCode: 404,
    })
  })

  it('deploys the bundled UI and configures external-ui with companion token', async () => {
    const uiYaml = `external-ui: ui
external-ui-url: https://example.test/upstream.tgz
rules:
  - MATCH,DIRECT
`
    const uiRoot = await mkdtemp(join(tmpdir(), 'mcxd-ui-'))
    dirs.push(uiRoot)
    const uiDist = join(uiRoot, 'dist-ui')
    await mkdir(uiDist, { recursive: true })
    await writeFile(join(uiDist, 'index.html'), '<html>fork-ui</html>', 'utf8')
    const { dir, configPath, service } = await setup({ yaml: uiYaml, uiDist })

    const before = await service.getMihomoWebUiStatus({
      serviceUrl: 'http://127.0.0.1:8099',
      token: 'tok-123',
    })
    expect(before).toMatchObject({
      externalUi: 'ui',
      externalUiUrl: 'https://example.test/upstream.tgz',
      uiDistAvailable: true,
      deployed: false,
    })

    const result = await service.configureMihomoWebUi({
      externalUi: 'ui-fork',
      serviceUrl: 'http://127.0.0.1:8099/',
      token: 'tok-123',
    })
    expect(result.restartRequired).toBe(true)
    expect(result.externalUi).toBe('ui-fork')
    expect(result.externalUiUrl).toBeUndefined()
    expect(result.deployed).toBe(true)
    const configJs = await readFile(join(dir, 'ui-fork', 'config.js'), 'utf8')
    expect(configJs).toContain(
      '"controlBase":"http://127.0.0.1:8099/api/control"',
    )
    expect(configJs).toContain('"controlToken":"tok-123"')
    expect(
      await readFile(join(dir, 'ui-fork', 'index.html'), 'utf8'),
    ).toContain('fork-ui')
    expect(await readFile(configPath, 'utf8')).toContain('external-ui: ui-fork')
    expect(await readFile(configPath, 'utf8')).not.toContain('external-ui-url')

    await expect(
      service.configureMihomoWebUi({
        externalUi: '../escape',
        serviceUrl: 'http://127.0.0.1:8099',
        token: 'tok-123',
      }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})
