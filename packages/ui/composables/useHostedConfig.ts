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

  async function requireAvailable(): Promise<void> {
    if (!available.value) {
      throw new Error(
        'metacubexd control API unavailable. Start the metacubexd service and write config.js from the Config page, or open http://127.0.0.1:8099.',
      )
    }
  }

  const previewProxyProvider = async (body: {
    kind: 'protocol' | 'subscription'
    input: string
  }): Promise<HostedProxyProviderPreview> => {
    await requireAvailable()
    return api.previewHostedProxyProvider(body)
  }

  const addProxyProvider = async (body: HostedProxyProviderInput) => {
    await requireAvailable()
    return api.addHostedProxyProvider(body)
  }

  const deleteProxyProvider = async (
    name: string,
    removeGroupReferences = false,
  ) => {
    await requireAvailable()
    return api.deleteHostedProxyProvider(name, removeGroupReferences)
  }

  const getRouting = async (): Promise<HostedRoutingState> => {
    await requireAvailable()
    return api.getHostedRouting()
  }

  const getMihomoWebUi = async (): Promise<HostedMihomoWebUiStatus> => {
    await requireAvailable()
    return api.getHostedMihomoWebUi()
  }

  const configureMihomoWebUi = async (): Promise<HostedMihomoWebUiStatus> => {
    await requireAvailable()
    return api.configureHostedMihomoWebUi()
  }

  const addRule = async (body: {
    rule: string
    position?: HostedRulePosition
  }): Promise<{ rules: string[] }> => {
    await requireAvailable()
    return api.addHostedRule(body)
  }

  const setRuleOrder = async (
    rules: string[],
  ): Promise<{ rules: string[] }> => {
    await requireAvailable()
    return api.setHostedRuleOrder(rules)
  }

  const addRuleProvider = async (body: {
    name: string
    provider: HostedRuleProviderInput
    rulePolicy?: string
    position?: HostedRulePosition
  }) => {
    await requireAvailable()
    return api.addHostedRuleProvider(body)
  }

  const updateRuleProviderPayload = async (name: string, payload: string[]) => {
    await requireAvailable()
    return api.updateHostedRuleProviderPayload(name, payload)
  }

  const deleteRuleProvider = async (
    name: string,
    removeReferencingRules = false,
  ) => {
    await requireAvailable()
    return api.deleteHostedRuleProvider(name, removeReferencingRules)
  }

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
