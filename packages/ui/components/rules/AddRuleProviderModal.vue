<script setup lang="ts">
import type { HostedRuleProviderInput } from '~/composables/useControlApi'
import { IconFilePlus, IconPlus } from '@tabler/icons-vue'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import Modal from '~/components/Modal.vue'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { controlErrorMessage } from '~/utils/controlError'

const emit = defineEmits<{
  saved: [name: string]
}>()

const { t } = useI18n()
const hostedConfig = useHostedConfig()
const proxiesStore = useProxiesStore()

const modalRef = ref<{ open: () => void; close: (force?: boolean) => void }>()
const providerTypes = ['inline', 'http', 'file'] as const
const name = ref('')
const type = ref<'inline' | 'http' | 'file'>('inline')
const behavior = ref<'classical' | 'domain' | 'ipcidr'>('classical')
const format = ref<'yaml' | 'text' | 'mrs'>('yaml')
const url = ref('')
const path = ref('')
const interval = ref(86400)
const proxy = ref('DIRECT')
const payloadText = ref('')
const addRule = ref(true)
const policy = ref('DIRECT')
const saving = ref(false)
const errorMessage = ref('')

const policyOptions = computed(() => {
  const groups = proxiesStore.proxies
    .filter((item) => Array.isArray(item.all) && item.all.length > 0)
    .map((item) => item.name)
  return [...new Set([...groups, 'DIRECT', 'REJECT'])]
})

const payloadPlaceholder = computed(() => {
  if (behavior.value === 'domain') return 'example.com\nexample.org'
  if (behavior.value === 'ipcidr') return '1.2.3.4/32\n2001:db8::/32'
  return 'DOMAIN-SUFFIX,example.com\nDOMAIN,ads.example.org'
})

watch(policyOptions, (options) => {
  if (!options.includes(policy.value) && options[0]) policy.value = options[0]
})

const payloadLines = computed(() =>
  payloadText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean),
)

async function submit() {
  if (saving.value) return
  const providerName = name.value.trim()
  if (!providerName) {
    errorMessage.value = t('ruleProviderNameRequired')
    return
  }
  if (providerName.includes(',') || /\s/.test(providerName)) {
    errorMessage.value = t('ruleProviderNameInvalid')
    return
  }
  const provider: HostedRuleProviderInput = {
    type: type.value,
    behavior: behavior.value,
  }
  if (type.value === 'inline') {
    if (payloadLines.value.length === 0) {
      errorMessage.value = t('ruleProviderPayloadRequired')
      return
    }
    provider.payload = payloadLines.value
  } else {
    provider.format = format.value
    if (type.value === 'http') {
      if (!url.value.trim()) {
        errorMessage.value = t('ruleProviderUrlRequired')
        return
      }
      provider.url = url.value.trim()
    }
    if (type.value === 'file') {
      if (!path.value.trim()) {
        errorMessage.value = t('ruleProviderPathRequired')
        return
      }
      provider.path = path.value.trim()
    }
    if (type.value === 'http' && path.value.trim()) {
      provider.path = path.value.trim()
    }
    const parsedInterval = Number(interval.value)
    if (!Number.isInteger(parsedInterval) || parsedInterval <= 0) {
      errorMessage.value = t('ruleProviderIntervalInvalid')
      return
    }
    provider.interval = parsedInterval
    if (proxy.value.trim()) provider.proxy = proxy.value.trim()
  }
  if (addRule.value && !policy.value.trim()) {
    errorMessage.value = t('ruleProviderPolicyRequired')
    return
  }

  saving.value = true
  errorMessage.value = ''
  try {
    const result = await hostedConfig.addRuleProvider({
      name: providerName,
      provider,
      ...(addRule.value ? { rulePolicy: policy.value.trim() } : {}),
    })
    toast.success(
      addRule.value
        ? t('ruleProviderAddedWithRule', { name: result.name })
        : t('ruleProviderAdded', { name: result.name }),
    )
    modalRef.value?.close(true)
    emit('saved', result.name)
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    saving.value = false
  }
}

function open() {
  name.value = ''
  type.value = 'inline'
  behavior.value = 'classical'
  format.value = 'yaml'
  url.value = ''
  path.value = ''
  interval.value = 86400
  proxy.value = 'DIRECT'
  payloadText.value = ''
  addRule.value = true
  policy.value = policyOptions.value[0] ?? 'DIRECT'
  errorMessage.value = ''
  void proxiesStore.fetchProxies().catch(() => {})
  modalRef.value?.open()
}

defineExpose({ open, close: (force?: boolean) => modalRef.value?.close(force) })
</script>

<template>
  <Modal ref="modalRef" :title="t('addRuleProvider')" size="xl">
    <template #icon>
      <IconFilePlus :size="24" />
    </template>

    <form class="flex flex-col gap-4" @submit.prevent="submit">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="rule-provider-name">
            {{ t('ruleProviderName') }}
          </label>
          <input
            id="rule-provider-name"
            v-model="name"
            type="text"
            spellcheck="false"
            autocomplete="off"
            class="input-bordered input w-full"
            placeholder="MyRules"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="rule-provider-behavior">
            {{ t('ruleProviderBehavior') }}
          </label>
          <select
            id="rule-provider-behavior"
            v-model="behavior"
            class="select-bordered select w-full"
          >
            <option value="classical">classical</option>
            <option value="domain">domain</option>
            <option value="ipcidr">ipcidr</option>
          </select>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">{{ t('ruleProviderType') }}</span>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="option in providerTypes"
            :key="option"
            type="button"
            class="rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
            :class="
              type === option
                ? 'border-primary/40 bg-primary/15 text-primary'
                : 'border-base-content/10 bg-base-200/60 text-base-content/70 hover:bg-base-content/5'
            "
            @click="type = option"
          >
            {{ option }}
          </button>
        </div>
      </div>

      <template v-if="type === 'inline'">
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="rule-provider-payload">
            {{ t('ruleProviderPayload') }}
          </label>
          <textarea
            id="rule-provider-payload"
            v-model="payloadText"
            rows="7"
            spellcheck="false"
            autocomplete="off"
            class="textarea-bordered textarea w-full font-mono text-xs leading-relaxed"
            :placeholder="payloadPlaceholder"
          />
          <p class="text-xs text-base-content/55">
            {{ t('ruleProviderPayloadHint') }}
          </p>
        </div>
      </template>

      <template v-else>
        <div class="grid gap-3 sm:grid-cols-2">
          <div
            v-if="type === 'http'"
            class="flex flex-col gap-1.5 sm:col-span-2"
          >
            <label class="text-sm font-medium" for="rule-provider-url">
              {{ t('ruleProviderUrl') }}
            </label>
            <input
              id="rule-provider-url"
              v-model="url"
              type="url"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full font-mono text-xs"
              placeholder="https://example.com/rules.mrs"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" for="rule-provider-path">
              {{ t('ruleProviderPath') }}
            </label>
            <input
              id="rule-provider-path"
              v-model="path"
              type="text"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full font-mono text-xs"
              :placeholder="
                type === 'file'
                  ? 'rules/my-rules.yaml'
                  : t('ruleProviderPathOptional')
              "
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" for="rule-provider-format">
              {{ t('ruleProviderFormat') }}
            </label>
            <select
              id="rule-provider-format"
              v-model="format"
              class="select-bordered select w-full"
            >
              <option value="yaml">yaml</option>
              <option value="text">text</option>
              <option value="mrs">mrs</option>
            </select>
          </div>
          <template v-if="type === 'http'">
            <div class="flex flex-col gap-1.5">
              <label class="text-sm font-medium" for="rule-provider-interval">
                {{ t('ruleProviderInterval') }}
              </label>
              <input
                id="rule-provider-interval"
                v-model.number="interval"
                type="number"
                min="60"
                step="60"
                class="input-bordered input w-full"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <label class="text-sm font-medium" for="rule-provider-proxy">
                {{ t('ruleProviderDownloadProxy') }}
              </label>
              <input
                id="rule-provider-proxy"
                v-model="proxy"
                type="text"
                spellcheck="false"
                autocomplete="off"
                class="input-bordered input w-full"
                placeholder="DIRECT"
              />
            </div>
          </template>
        </div>
      </template>

      <div
        class="flex flex-col gap-2 rounded-xl border border-base-content/10 bg-base-200/50 p-3"
      >
        <label class="flex cursor-pointer items-center gap-2 text-sm">
          <input
            v-model="addRule"
            type="checkbox"
            class="checkbox checkbox-sm"
          />
          <span>{{ t('ruleProviderAddRule') }}</span>
        </label>
        <div v-if="addRule" class="flex items-center gap-2">
          <label
            class="text-sm text-base-content/70"
            for="rule-provider-policy"
          >
            {{ t('ruleProviderRulePolicy') }}
          </label>
          <select
            id="rule-provider-policy"
            v-model="policy"
            class="select-bordered select select-sm"
          >
            <option v-for="item in policyOptions" :key="item" :value="item">
              {{ item }}
            </option>
          </select>
        </div>
        <p class="text-xs text-base-content/55">
          {{ t('ruleProviderAddRuleHint') }}
        </p>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
      >
        {{ errorMessage }}
      </div>
    </form>

    <template #actions>
      <Button
        type="button"
        class="rounded-lg border border-base-content/10 bg-base-200 px-4 py-2 text-sm font-medium transition-colors hover:bg-base-content/10"
        @click="modalRef?.close()"
      >
        {{ t('cancel') }}
      </Button>
      <Button
        type="button"
        class="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-content transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="saving"
        @click="submit"
      >
        <IconPlus :size="16" />
        {{ saving ? t('ruleProviderAdding') : t('ruleProviderAddButton') }}
      </Button>
    </template>
  </Modal>
</template>
