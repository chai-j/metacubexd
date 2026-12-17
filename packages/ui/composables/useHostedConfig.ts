import type {
  HostedMihomoWebUiStatus,
  HostedProxyProviderInput,
  HostedProxyProviderPreview,
  HostedRoutingState,
  HostedRulePosition,
  HostedRuleProviderInput,
} from './useControlApi'
import { useControlApi } from './useControlApi'
import { useControlInfo } from './useControlInfo'

/**
 * Hosted companion config mutations. Only available when the control API
 * advertises `config-mutations` (the local companion attached to an existing
 * mihomo config file). The managed agent keeps its own profile editor flow.
 */
export function useHostedConfig() {
  const api = useControlApi()
  const { hasFeature } = useControlInfo()
  const available = computed(() => hasFeature('config-mutations'))

  const previewProxyProvider = (body: {
    kind: 'protocol' | 'subscription'
    input: string
  }): Promise<HostedProxyProviderPreview> =>
    api.previewHostedProxyProvider(body)

  const addProxyProvider = (body: HostedProxyProviderInput) =>
    api.addHostedProxyProvider(body)

  const deleteProxyProvider = (name: string, removeGroupReferences = false) =>
    api.deleteHostedProxyProvider(name, removeGroupReferences)

  const getRouting = (): Promise<HostedRoutingState> => api.getHostedRouting()

  const getMihomoWebUi = (): Promise<HostedMihomoWebUiStatus> =>
    api.getHostedMihomoWebUi()

  const configureMihomoWebUi = (
    externalUi: string,
  ): Promise<HostedMihomoWebUiStatus> =>
    api.configureHostedMihomoWebUi(externalUi)

  const addRule = (body: {
    rule: string
    position?: HostedRulePosition
  }): Promise<{ rules: string[] }> => api.addHostedRule(body)

  const setRuleOrder = (rules: string[]): Promise<{ rules: string[] }> =>
    api.setHostedRuleOrder(rules)

  const addRuleProvider = (body: {
    name: string
    provider: HostedRuleProviderInput
    rulePolicy?: string
    position?: HostedRulePosition
  }) => api.addHostedRuleProvider(body)

  const updateRuleProviderPayload = (name: string, payload: string[]) =>
    api.updateHostedRuleProviderPayload(name, payload)

  const deleteRuleProvider = (name: string, removeReferencingRules = false) =>
    api.deleteHostedRuleProvider(name, removeReferencingRules)

  return {
    available,
    previewProxyProvider,
    addProxyProvider,
    deleteProxyProvider,
    getRouting,
    getMihomoWebUi,
    configureMihomoWebUi,
    addRule,
    setRuleOrder,
    addRuleProvider,
    updateRuleProviderPayload,
    deleteRuleProvider,
  }
}
