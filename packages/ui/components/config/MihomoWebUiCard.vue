<script setup lang="ts">
import type { HostedMihomoWebUiStatus } from '~/composables/useControlApi'
import {
  IconCheck,
  IconExternalLink,
  IconGlobe,
  IconRefresh,
} from '@tabler/icons-vue'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import {
  readManualControlConfig,
  saveManualControlConfig,
} from '~/composables/useControlApi'
import { useControlInfo } from '~/composables/useControlInfo'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { controlErrorMessage } from '~/utils/controlError'

const { t } = useI18n()
const hosted = useHostedConfig()
const controlInfo = useControlInfo()

const stored = readManualControlConfig()
const manualBase = ref(stored?.base || 'http://127.0.0.1:8099/api/control')
const manualToken = ref(stored?.token || '')
const status = ref<HostedMihomoWebUiStatus | null>(null)
const initialized = ref(false)
const loading = ref(false)
const saving = ref(false)
const errorMessage = ref('')

function normalizeControlBase(input: string): string {
  let value = input.trim()
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`
  const url = new URL(value)
  let path = url.pathname.replace(/\/+$/, '')
  if (!path.endsWith('/api/control')) path = `${path}/api/control`
  url.pathname = path
  return url.toString().replace(/\/+$/, '')
}

async function loadStatus() {
  if (!hosted.available.value) {
    status.value = null
    return
  }
  loading.value = true
  try {
    const next = await hosted.getMihomoWebUi()
    status.value = next
    if (!initialized.value) {
      manualBase.value = next.controlBase
      manualToken.value = next.token
      initialized.value = true
    }
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    loading.value = false
  }
}

async function saveConnection() {
  if (saving.value) return
  errorMessage.value = ''
  let base: string
  try {
    base = normalizeControlBase(manualBase.value)
  } catch {
    errorMessage.value = t('mihomoWebUiInvalidBase')
    return
  }
  const token = manualToken.value.trim()
  if (!token) {
    errorMessage.value = t('mihomoWebUiTokenRequired')
    return
  }
  saving.value = true
  try {
    let response: Response
    try {
      response = await fetch(`${base}/info`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    } catch {
      throw new Error(t('mihomoWebUiConnectFailed'))
    }
    if (response.status === 401) throw new Error(t('mihomoWebUiAuthFailed'))
    if (!response.ok) throw new Error(t('mihomoWebUiConnectFailed'))

    saveManualControlConfig({ base, token })
    await controlInfo.refresh()
    if (!hosted.available.value) throw new Error(t('mihomoWebUiConnectFailed'))

    // Persist the same values into the current external-ui config.js. If the
    // directory is not writable, the in-browser connection still works.
    try {
      status.value = await hosted.configureMihomoWebUi()
      toast.success(t('mihomoWebUiSaved'))
    } catch (writeError) {
      status.value = await hosted.getMihomoWebUi().catch(() => null)
      errorMessage.value = controlErrorMessage(writeError)
      toast.error(t('mihomoWebUiWriteFailed'))
      return
    }
    toast.success(t('mihomoWebUiConnected'))
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    saving.value = false
  }
}

watch(
  () => hosted.available.value,
  (available) => {
    if (available) void loadStatus()
    else status.value = null
  },
  { immediate: true },
)
</script>

<template>
  <div class="config-card animate-fade-slide-in-3 col-span-1 lg:col-span-2">
    <div
      class="flex items-center gap-2 border-b border-base-content/5 bg-base-300/30 px-4 py-3 text-sm font-semibold"
    >
      <IconGlobe :size="20" />
      <span>{{ t('mihomoWebUiIntegration') }}</span>
      <span class="ml-auto flex items-center gap-1.5 text-xs font-normal">
        <span
          v-if="status?.deployed"
          class="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 font-medium text-success"
        >
          <IconCheck :size="12" />
          {{ t('mihomoWebUiWritten') }}
        </span>
        <span
          v-else-if="hosted.available.value"
          class="rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary"
        >
          {{ t('mihomoWebUiConnectedBadge') }}
        </span>
        <span
          v-else
          class="rounded-md bg-warning/10 px-2 py-0.5 font-medium text-warning"
        >
          {{ t('mihomoWebUiDisconnectedBadge') }}
        </span>
      </span>
    </div>

    <div class="flex flex-col gap-3 p-4">
      <p class="text-xs leading-relaxed text-base-content/60">
        {{ t('mihomoWebUiDescSimple') }}
      </p>

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <label
            class="text-xs font-medium text-base-content/60"
            for="mihomo-webui-control-base"
          >
            {{ t('mihomoWebUiControlBase') }}
          </label>
          <div class="flex items-center gap-1.5">
            <input
              id="mihomo-webui-control-base"
              v-model="manualBase"
              type="url"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full font-mono input-sm"
              placeholder="http://127.0.0.1:8099/api/control"
              @keyup.enter="saveConnection"
            />
            <a
              :href="manualBase.replace(/\/api\/control\/?$/, '')"
              target="_blank"
              rel="noopener noreferrer"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base-content/50 transition-colors hover:bg-primary/15 hover:text-primary"
              :title="t('mihomoWebUiOpen')"
            >
              <IconExternalLink :size="14" />
            </a>
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            class="text-xs font-medium text-base-content/60"
            for="mihomo-webui-token"
          >
            {{ t('mihomoWebUiTokenInput') }}
          </label>
          <input
            id="mihomo-webui-token"
            v-model="manualToken"
            type="password"
            spellcheck="false"
            autocomplete="off"
            class="input-bordered input w-full font-mono input-sm"
            placeholder="Token"
            @keyup.enter="saveConnection"
          />
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          class="flex items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-content transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          :loading="saving || loading"
          :disabled="saving || loading"
          @click="saveConnection"
        >
          {{
            saving ? t('mihomoWebUiConnecting') : t('mihomoWebUiConnectSave')
          }}
        </Button>
        <span class="text-[0.7rem] leading-relaxed text-base-content/50">
          {{ t('mihomoWebUiApplyHintSimple') }}
        </span>
        <Button
          v-if="!hosted.available.value"
          type="button"
          class="ml-auto flex shrink-0 items-center gap-1 text-xs"
          @click="loadStatus"
        >
          <IconRefresh :size="13" />
          {{ t('retry') }}
        </Button>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-xs text-error"
      >
        {{ errorMessage }}
      </div>
    </div>
  </div>
</template>
