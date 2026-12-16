<script setup lang="ts">
import type {
  HostedProxyProviderPreview,
  HostedProxySummary,
} from '~/composables/useControlApi'
import {
  IconCloudDownload,
  IconLink,
  IconPlus,
  IconRefresh,
  IconRss,
} from '@tabler/icons-vue'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import Modal from '~/components/Modal.vue'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { controlErrorMessage } from '~/utils/controlError'

const emit = defineEmits<{
  added: [name: string]
}>()

const { t } = useI18n()
const hostedConfig = useHostedConfig()

const modalRef = ref<{ open: () => void; close: (force?: boolean) => void }>()
const kind = ref<'protocol' | 'subscription'>('protocol')
const source = ref('')
const name = ref('')
const interval = ref(86400)
const proxy = ref('DIRECT')
const prefix = ref('')
const preview = ref<HostedProxyProviderPreview | null>(null)
const previewedSource = ref('')
const parsing = ref(false)
const saving = ref(false)
const errorMessage = ref('')

const previewMatches = computed(
  () =>
    preview.value !== null &&
    preview.value.kind === kind.value &&
    previewedSource.value === source.value.trim(),
)

const canSubmit = computed(
  () => previewMatches.value && name.value.trim().length > 0 && !saving.value,
)

function formatLabel(format: string): string {
  switch (format) {
    case 'uri':
      return t('proxyProviderFormatUri')
    case 'uri-list':
      return t('proxyProviderFormatUriList')
    case 'base64':
      return t('proxyProviderFormatBase64')
    case 'clash':
      return t('proxyProviderFormatClash')
    default:
      return format
  }
}

function summaryLine(item: HostedProxySummary): string {
  const server = item.server.includes(':') ? `[${item.server}]` : item.server
  return `${item.type} · ${server}:${item.port}`
}

function resetPreview() {
  preview.value = null
  previewedSource.value = ''
  errorMessage.value = ''
}

function setKind(next: 'protocol' | 'subscription') {
  if (kind.value === next) return
  kind.value = next
  resetPreview()
  name.value = ''
}

watch(source, () => {
  if (!previewMatches.value) errorMessage.value = ''
})

async function parseInput(): Promise<HostedProxyProviderPreview | null> {
  const input = source.value.trim()
  if (!input) {
    errorMessage.value = t('proxyProviderSourceRequired')
    return null
  }
  parsing.value = true
  errorMessage.value = ''
  try {
    const result = await hostedConfig.previewProxyProvider({
      kind: kind.value,
      input,
    })
    preview.value = result
    previewedSource.value = input
    if (result.suggestedName) name.value = result.suggestedName
    return result
  } catch (error) {
    preview.value = null
    previewedSource.value = ''
    errorMessage.value = controlErrorMessage(error)
    return null
  } finally {
    parsing.value = false
  }
}

async function submit() {
  if (saving.value) return
  if (!previewMatches.value) {
    const parsed = await parseInput()
    if (!parsed) return
  }
  if (!name.value.trim()) {
    errorMessage.value = t('proxyProviderNameRequired')
    return
  }
  const updateInterval = Number(interval.value)
  if (
    kind.value === 'subscription' &&
    (!Number.isInteger(updateInterval) || updateInterval <= 0)
  ) {
    errorMessage.value = t('proxyProviderIntervalInvalid')
    return
  }
  saving.value = true
  errorMessage.value = ''
  try {
    const result = await hostedConfig.addProxyProvider({
      kind: kind.value,
      input: source.value.trim(),
      name: name.value.trim(),
      ...(kind.value === 'subscription'
        ? {
            interval: updateInterval,
            proxy: proxy.value.trim() || undefined,
            prefix: prefix.value.trim() || undefined,
          }
        : {}),
    })
    toast.success(t('proxyProviderAdded', { name: result.name }))
    modalRef.value?.close(true)
    emit('added', result.name)
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    saving.value = false
  }
}

function open() {
  kind.value = 'protocol'
  source.value = ''
  name.value = ''
  interval.value = 86400
  proxy.value = 'DIRECT'
  prefix.value = ''
  resetPreview()
  modalRef.value?.open()
}

defineExpose({ open, close: (force?: boolean) => modalRef.value?.close(force) })
</script>

<template>
  <Modal ref="modalRef" :title="t('addProxyProvider')" size="xl">
    <template #icon>
      <IconCloudDownload :size="24" />
    </template>

    <form class="flex flex-col gap-4" @submit.prevent="submit">
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
          :class="
            kind === 'protocol'
              ? 'border-primary/40 bg-primary/15 text-primary'
              : 'border-base-content/10 bg-base-200/60 text-base-content/70 hover:bg-base-content/5'
          "
          @click="setKind('protocol')"
        >
          <IconLink :size="16" />
          {{ t('proxyProviderTypeProtocol') }}
        </button>
        <button
          type="button"
          class="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
          :class="
            kind === 'subscription'
              ? 'border-primary/40 bg-primary/15 text-primary'
              : 'border-base-content/10 bg-base-200/60 text-base-content/70 hover:bg-base-content/5'
          "
          @click="setKind('subscription')"
        >
          <IconRss :size="16" />
          {{ t('proxyProviderTypeSubscription') }}
        </button>
      </div>

      <p class="text-xs leading-relaxed text-base-content/60">
        {{
          kind === 'protocol'
            ? t('proxyProviderProtocolHint')
            : t('proxyProviderSubscriptionHint')
        }}
      </p>

      <div class="flex flex-col gap-1.5">
        <label class="text-sm font-medium" for="proxy-provider-source">
          {{
            kind === 'protocol'
              ? t('proxyProviderProtocolUrl')
              : t('proxyProviderSubscriptionUrl')
          }}
        </label>
        <textarea
          id="proxy-provider-source"
          v-model="source"
          rows="3"
          spellcheck="false"
          autocomplete="off"
          class="textarea-bordered textarea w-full font-mono text-xs leading-relaxed"
          :placeholder="
            kind === 'protocol'
              ? 'vless://... or trojan://... or ss://...'
              : 'https://example.com/subscription'
          "
        />
      </div>

      <div class="flex items-center gap-2">
        <Button
          type="button"
          class="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/10 px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="parsing || !source.trim()"
          @click="parseInput"
        >
          <IconRefresh :size="16" :class="{ 'animate-spin': parsing }" />
          {{ parsing ? t('proxyProviderParsing') : t('proxyProviderParse') }}
        </Button>
        <span v-if="previewMatches" class="text-xs text-success">
          {{ t('proxyProviderParsed', { count: preview?.total ?? 0 }) }}
        </span>
      </div>

      <div
        v-if="previewMatches && preview"
        class="flex flex-col gap-2 rounded-xl border border-base-content/10 bg-base-200/50 p-3"
      >
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="font-medium">
            {{ t('proxyProviderPreview') }}
          </span>
          <span
            class="rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
          >
            {{ formatLabel(preview.format) }}
          </span>
          <span class="text-xs text-base-content/60">
            {{ preview.total }} {{ t('proxyProviderNodes') }}
          </span>
        </div>
        <div
          v-if="preview.proxies.length"
          class="flex max-h-44 flex-col gap-1 overflow-y-auto rounded-lg bg-base-100/70 p-2 font-mono text-xs"
        >
          <div
            v-for="(item, index) in preview.proxies"
            :key="`${item.name}-${index}`"
            class="flex min-w-0 items-center justify-between gap-3"
          >
            <span class="min-w-0 truncate">{{ item.name }}</span>
            <span class="shrink-0 text-base-content/55">
              {{ summaryLine(item) }}
            </span>
          </div>
        </div>
        <div
          v-if="preview.errors.length"
          class="rounded-lg border border-warning/30 bg-warning/10 p-2 text-xs text-warning"
        >
          {{ t('proxyProviderSkippedLines', { count: preview.errors.length }) }}
          <div
            v-for="item in preview.errors.slice(0, 3)"
            :key="item.line"
            class="mt-1 truncate font-mono opacity-80"
          >
            #{{ item.line }}: {{ item.message }}
          </div>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <label class="text-sm font-medium" for="proxy-provider-name">
            {{ t('proxyProviderName') }}
          </label>
          <input
            id="proxy-provider-name"
            v-model="name"
            type="text"
            spellcheck="false"
            autocomplete="off"
            class="input-bordered input w-full"
            :placeholder="t('proxyProviderNamePlaceholder')"
          />
        </div>

        <template v-if="kind === 'subscription'">
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" for="proxy-provider-interval">
              {{ t('proxyProviderInterval') }}
            </label>
            <input
              id="proxy-provider-interval"
              v-model.number="interval"
              type="number"
              min="60"
              step="60"
              class="input-bordered input w-full"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" for="proxy-provider-proxy">
              {{ t('proxyProviderDownloadProxy') }}
            </label>
            <input
              id="proxy-provider-proxy"
              v-model="proxy"
              type="text"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full"
              placeholder="DIRECT"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" for="proxy-provider-prefix">
              {{ t('proxyProviderPrefix') }}
            </label>
            <input
              id="proxy-provider-prefix"
              v-model="prefix"
              type="text"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full"
              :placeholder="t('proxyProviderPrefixPlaceholder')"
            />
          </div>
        </template>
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
        {{ saving ? t('proxyProviderAdding') : t('proxyProviderAddButton') }}
      </Button>
    </template>
  </Modal>
</template>
