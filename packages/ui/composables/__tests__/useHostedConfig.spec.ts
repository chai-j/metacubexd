import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHostedConfig } from '../useHostedConfig'

const api = {
  previewHostedProxyProvider: vi.fn(),
  addHostedProxyProvider: vi.fn(),
  deleteHostedProxyProvider: vi.fn(),
  getHostedRouting: vi.fn(),
  getHostedMihomoWebUi: vi.fn(),
  configureHostedMihomoWebUi: vi.fn(),
  addHostedRule: vi.fn(),
  setHostedRuleOrder: vi.fn(),
  addHostedRuleProvider: vi.fn(),
  updateHostedRuleProviderPayload: vi.fn(),
  deleteHostedRuleProvider: vi.fn(),
}
vi.mock('../useControlApi', () => ({ useControlApi: () => api }))

let featurePresent = true
vi.mock('../useControlInfo', () => ({
  useControlInfo: () => ({
    hasFeature: (feature: string) =>
      featurePresent && feature === 'config-mutations',
  }),
}))

describe('useHostedConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    featurePresent = true
  })

  it('is available only with config-mutations', () => {
    expect(useHostedConfig().available.value).toBe(true)
    featurePresent = false
    expect(useHostedConfig().available.value).toBe(false)
  })

  it('delegates provider and routing mutations to the control API', async () => {
    const hosted = useHostedConfig()
    await hosted.previewProxyProvider({ kind: 'protocol', input: 'ss://x' })
    expect(api.previewHostedProxyProvider).toHaveBeenCalledWith({
      kind: 'protocol',
      input: 'ss://x',
    })
    await hosted.addProxyProvider({
      kind: 'subscription',
      input: 'https://sub.example',
      name: 'sub',
    })
    expect(api.addHostedProxyProvider).toHaveBeenCalledWith({
      kind: 'subscription',
      input: 'https://sub.example',
      name: 'sub',
    })
    await hosted.deleteProxyProvider('sub', true)
    expect(api.deleteHostedProxyProvider).toHaveBeenCalledWith('sub', true)
    await hosted.addRule({ rule: 'DOMAIN,a.test,DIRECT', position: 'top' })
    expect(api.addHostedRule).toHaveBeenCalledWith({
      rule: 'DOMAIN,a.test,DIRECT',
      position: 'top',
    })
    await hosted.setRuleOrder(['MATCH,DIRECT'])
    expect(api.setHostedRuleOrder).toHaveBeenCalledWith(['MATCH,DIRECT'])
    await hosted.addRuleProvider({
      name: 'Mine',
      provider: {
        type: 'inline',
        behavior: 'classical',
        payload: ['DOMAIN,a.test'],
      },
    })
    expect(api.addHostedRuleProvider).toHaveBeenCalled()
    await hosted.updateRuleProviderPayload('Mine', ['DOMAIN,b.test'])
    expect(api.updateHostedRuleProviderPayload).toHaveBeenCalledWith('Mine', [
      'DOMAIN,b.test',
    ])
    await hosted.deleteRuleProvider('Mine', true)
    expect(api.deleteHostedRuleProvider).toHaveBeenCalledWith('Mine', true)
    await hosted.getRouting()
    expect(api.getHostedRouting).toHaveBeenCalled()
    await hosted.getMihomoWebUi()
    expect(api.getHostedMihomoWebUi).toHaveBeenCalled()
    await hosted.configureMihomoWebUi('ui-fork')
    expect(api.configureHostedMihomoWebUi).toHaveBeenCalledWith('ui-fork')
  })
})
