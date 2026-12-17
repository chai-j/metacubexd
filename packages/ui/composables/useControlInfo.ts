// packages/ui/composables/useControlInfo.ts
import type { ControlFeature, ControlInfo } from '~/types/control'
import { useControlApi } from './useControlApi'

// Module-level singleton: probe /api/control/info once per page load, with an
// explicit refresh() for when the user supplies a manual companion connection.
const hasAgent = ref(false)
const features = ref<ControlFeature[]>([])
const info = ref<ControlInfo | null>(null)
const ready = ref(false)
let started = false

function probe(force = false): Promise<void> {
  if (started && !force) return Promise.resolve()
  started = true
  ready.value = false
  const api = useControlApi()
  return api
    .getInfo()
    .then((res) => {
      info.value = res
      hasAgent.value = res.hasAgent === true
      features.value = Array.isArray(res.features) ? res.features : []
    })
    .catch(() => {
      // 404 or network error => plain remote panel mode (today's behaviour).
      hasAgent.value = false
      features.value = []
      info.value = null
    })
    .finally(() => {
      ready.value = true
    })
}

export function useControlInfo() {
  void probe()
  const hasFeature = (f: ControlFeature) => features.value.includes(f)
  const refresh = () => probe(true)
  return { hasAgent, features, info, ready, hasFeature, refresh }
}
