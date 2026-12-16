<script setup lang="ts">
import { IconCheck, IconFilePencil } from '@tabler/icons-vue'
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

const modalRef = ref<{ open: () => void; close: (force?: boolean) => void }>()
const providerName = ref('')
const behavior = ref('classical')
const payloadText = ref('')
const saving = ref(false)
const errorMessage = ref('')

const payloadLines = computed(() =>
  payloadText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean),
)

async function submit() {
  if (saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    await hostedConfig.updateRuleProviderPayload(
      providerName.value,
      payloadLines.value,
    )
    toast.success(t('ruleProviderPayloadSaved', { name: providerName.value }))
    modalRef.value?.close(true)
    emit('saved', providerName.value)
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    saving.value = false
  }
}

function open(options: { name: string; behavior: string; payload: string[] }) {
  providerName.value = options.name
  behavior.value = options.behavior || 'classical'
  payloadText.value = options.payload.join('\n')
  errorMessage.value = ''
  modalRef.value?.open()
}

defineExpose({ open, close: (force?: boolean) => modalRef.value?.close(force) })
</script>

<template>
  <Modal
    ref="modalRef"
    :title="t('editRuleProviderPayload', { name: providerName })"
    size="xl"
  >
    <template #icon>
      <IconFilePencil :size="24" />
    </template>

    <div class="flex flex-col gap-3">
      <p class="text-xs text-base-content/60">
        {{ t('editRuleProviderPayloadHint') }}
      </p>
      <div class="flex items-center gap-2 text-sm">
        <span class="text-base-content/60"
          >{{ t('ruleProviderBehavior') }}:</span
        >
        <span
          class="rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
        >
          {{ behavior }}
        </span>
        <span class="ml-auto text-xs text-base-content/55">
          {{ payloadLines.length }} {{ t('ruleProviderItems') }}
        </span>
      </div>
      <textarea
        v-model="payloadText"
        rows="14"
        spellcheck="false"
        autocomplete="off"
        class="textarea-bordered textarea w-full font-mono text-xs leading-relaxed"
        placeholder="DOMAIN-SUFFIX,example.com&#10;DOMAIN,ads.example.org"
      />
      <div
        v-if="errorMessage"
        class="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
      >
        {{ errorMessage }}
      </div>
    </div>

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
        <IconCheck :size="16" />
        {{ saving ? t('saving') : t('save') }}
      </Button>
    </template>
  </Modal>
</template>
