<script setup lang="ts">
import type { HostedRulePosition } from '~/composables/useControlApi'
import type { Connection } from '~/types'
import type { ConnectionRuleType } from '~/utils/connectionRule'
import { IconPlus, IconRoute } from '@tabler/icons-vue'
import { useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import Modal from '~/components/Modal.vue'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { queryKeys } from '~/composables/useQueries'
import {
  buildRuleLine,
  CONNECTION_RULE_TYPES,
  normalizeRuleValue,
  suggestRuleFromConnection,
  validateRuleValue,
} from '~/utils/connectionRule'
import { controlErrorMessage } from '~/utils/controlError'

const emit = defineEmits<{
  saved: [rule: string]
}>()

const { t } = useI18n()
const hostedConfig = useHostedConfig()
const proxiesStore = useProxiesStore()
const queryClient = useQueryClient()

const modalRef = ref<{ open: () => void; close: (force?: boolean) => void }>()
const connection = ref<Connection | null>(null)
const ruleType = ref<ConnectionRuleType>('DOMAIN-SUFFIX')
const ruleValue = ref('')
const policy = ref('DIRECT')
const position = ref<HostedRulePosition>('before-match')
const saving = ref(false)
const errorMessage = ref('')

const policyOptions = computed(() => {
  const groups = proxiesStore.proxies
    .filter((item) => Array.isArray(item.all) && item.all.length > 0)
    .map((item) => item.name)
  return [...new Set([...groups, 'DIRECT', 'REJECT'])]
})

const validationError = computed(() =>
  validateRuleValue(ruleType.value, ruleValue.value),
)

const rulePreview = computed(() =>
  buildRuleLine(
    ruleType.value,
    normalizeRuleValue(ruleType.value, ruleValue.value),
    policy.value,
  ),
)

const canSubmit = computed(
  () =>
    !validationError.value &&
    Boolean(ruleValue.value.trim()) &&
    Boolean(policy.value.trim()) &&
    !saving.value,
)

watch(policyOptions, (options) => {
  if (!options.includes(policy.value) && options[0]) policy.value = options[0]
})

const connectionSummary = computed(() => {
  const metadata = connection.value?.metadata
  if (!metadata) return null
  const host = metadata.sniffHost || metadata.host || '-'
  const destination = metadata.destinationPort
    ? `${metadata.destinationIP || host}:${metadata.destinationPort}`
    : metadata.destinationIP || host
  return {
    host,
    destination,
    process: metadata.process || metadata.processPath || '-',
    network: metadata.network || metadata.type || '-',
  }
})

async function submit() {
  if (!canSubmit.value || !hostedConfig.available.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    await hostedConfig.addRule({
      rule: rulePreview.value,
      position: position.value,
    })
    await queryClient.invalidateQueries({ queryKey: queryKeys.rules })
    toast.success(t('connectionRuleAdded', { rule: rulePreview.value }))
    modalRef.value?.close(true)
    emit('saved', rulePreview.value)
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    saving.value = false
  }
}

function open(nextConnection: Connection) {
  connection.value = nextConnection
  const suggestion = suggestRuleFromConnection(nextConnection.metadata)
  ruleType.value = suggestion.type
  ruleValue.value = suggestion.value
  const chainPolicy = nextConnection.chains.find((item) =>
    policyOptions.value.includes(item),
  )
  policy.value = chainPolicy || policyOptions.value[0] || 'DIRECT'
  position.value = 'before-match'
  errorMessage.value = ''
  void proxiesStore.fetchProxies().catch(() => {})
  modalRef.value?.open()
}

defineExpose({ open, close: (force?: boolean) => modalRef.value?.close(force) })
</script>

<template>
  <Modal ref="modalRef" :title="t('connectionAddAsRule')" size="xl">
    <template #icon>
      <IconRoute :size="24" />
    </template>

    <form class="flex flex-col gap-4" @submit.prevent="submit">
      <div
        v-if="connectionSummary"
        class="grid gap-2 rounded-xl border border-base-content/10 bg-base-200/50 p-3 text-xs sm:grid-cols-2"
      >
        <div class="min-w-0">
          <div class="text-base-content/55">{{ t('host') }}</div>
          <div class="truncate font-mono">{{ connectionSummary.host }}</div>
        </div>
        <div class="min-w-0">
          <div class="text-base-content/55">{{ t('destination') }}</div>
          <div class="truncate font-mono">
            {{ connectionSummary.destination }}
          </div>
        </div>
        <div class="min-w-0">
          <div class="text-base-content/55">{{ t('process') }}</div>
          <div class="truncate font-mono">{{ connectionSummary.process }}</div>
        </div>
        <div class="min-w-0">
          <div class="text-base-content/55">{{ t('network') }}</div>
          <div class="font-mono">{{ connectionSummary.network }}</div>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-[11rem_1fr]">
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="connection-rule-type">
            {{ t('ruleType') }}
          </label>
          <select
            id="connection-rule-type"
            v-model="ruleType"
            class="select-bordered select w-full"
          >
            <option
              v-for="item in CONNECTION_RULE_TYPES"
              :key="item"
              :value="item"
            >
              {{ item }}
            </option>
          </select>
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="connection-rule-value">
            {{ t('ruleValue') }}
          </label>
          <input
            id="connection-rule-value"
            v-model="ruleValue"
            type="text"
            spellcheck="false"
            autocomplete="off"
            class="input-bordered input w-full font-mono text-sm"
            :placeholder="
              ruleType === 'IP-CIDR'
                ? '1.2.3.4/32'
                : ruleType === 'IP-CIDR6'
                  ? '2001:db8::1/128'
                  : ruleType === 'DST-PORT'
                    ? '443'
                    : 'example.com'
            "
          />
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="connection-rule-policy">
            {{ t('rulePolicy') }}
          </label>
          <select
            id="connection-rule-policy"
            v-model="policy"
            class="select-bordered select w-full"
          >
            <option v-for="item in policyOptions" :key="item" :value="item">
              {{ item }}
            </option>
          </select>
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="connection-rule-position">
            {{ t('ruleInsertPosition') }}
          </label>
          <select
            id="connection-rule-position"
            v-model="position"
            class="select-bordered select w-full"
          >
            <option value="before-match">
              {{ t('rulePositionBeforeMatch') }}
            </option>
            <option value="top">{{ t('rulePositionTop') }}</option>
            <option value="bottom">{{ t('rulePositionBottom') }}</option>
          </select>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">{{ t('rulePreview') }}</span>
        <code
          class="block overflow-x-auto rounded-lg border border-primary/15 bg-primary/8 px-3 py-2 text-xs text-primary"
        >
          {{ rulePreview }}
        </code>
        <p v-if="validationError" class="text-xs text-error">
          {{ validationError }}
        </p>
        <p v-else class="text-xs text-base-content/55">
          {{ t('rulePositionHint') }}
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
        :disabled="!canSubmit"
        @click="submit"
      >
        <IconPlus :size="16" />
        {{ saving ? t('saving') : t('connectionAddRuleSave') }}
      </Button>
    </template>
  </Modal>
</template>
