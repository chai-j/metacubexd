<script setup lang="ts">
import type { HostedMihomoWebUiStatus } from '~/composables/useControlApi'
import {
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconFileCode,
  IconGlobe,
  IconRefresh,
} from '@tabler/icons-vue'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import { saveManualControlConfig } from '~/composables/useControlApi'
import { useControlInfo } from '~/composables/useControlInfo'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { controlErrorMessage } from '~/utils/controlError'

const { t } = useI18n()
const hosted = useHostedConfig()
const controlInfo = useControlInfo()

const status = ref<HostedMihomoWebUiStatus | null>(null)
const loading = ref(false)
const applying = ref(false)
const errorMessage = ref('')
const saved = ref(false)
const tokenVisible = ref(false)
const manualBase = ref('http://127.0.0.1:8099/api/control')
const manualToken = ref('')
const connecting = ref(false)
const manualError = ref('')

const hasToken = computed(() => Boolean(status.value?.token))

const displayedToken = computed(() => {
  const token = status.value?.token ?? ''
  if (!token) return t('mihomoWebUiTokenEmpty')
  return tokenVisible.value ? token : '•'.repeat(Math.min(token.length, 24))
})

async function copyValue(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(t('copy'))
  } catch {
    toast.error(t('copy'))
  }
}

async function loadStatus() {
  if (!hosted.available.value) return
  loading.value = true
  errorMessage.value = ''
  try {
    status.value = await hosted.getMihomoWebUi()
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    loading.value = false
  }
}

function normalizeControlBase(input: string): string {
  let value = input.trim()
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`
  const url = new URL(value)
  let path = url.pathname.replace(/\/+$/, '')
  if (!path.endsWith('/api/control')) path = `${path}/api/control`
  url.pathname = path
  return url.toString().replace(/\/+$/, '')
}

async function connectManual() {
  if (connecting.value) return
  manualError.value = ''
  let base: string
  try {
    base = normalizeControlBase(manualBase.value)
  } catch {
    manualError.value = t('mihomoWebUiInvalidBase')
    return
  }
  const token = manualToken.value.trim()
  if (!token) {
    manualError.value = t('mihomoWebUiTokenRequired')
    return
  }
  connecting.value = true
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
    await loadStatus()
    toast.success(t('mihomoWebUiConnected'))
  } catch (error) {
    manualError.value = controlErrorMessage(error)
  } finally {
    connecting.value = false
  }
}

async function writeConfig() {
  if (applying.value) return
  applying.value = true
  errorMessage.value = ''
  saved.value = false
  try {
    status.value = await hosted.configureMihomoWebUi()
    saved.value = true
    toast.success(t('mihomoWebUiSaved'))
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
    await loadStatus()
  } finally {
    applying.value = false
  }
}

watch(
  () => hosted.available.value,
  (available) => {
    if (available) void loadStatus()
    else {
      status.value = null
      errorMessage.value = ''
    }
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
    </div>

    <div class="flex flex-col gap-3 p-4">
      <p class="text-xs leading-relaxed text-base-content/60">
        {{ t('mihomoWebUiDesc') }}
      </p>

      <div
        v-if="!hosted.available.value"
        class="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-warning"
      >
        <div>
          <div class="font-medium">{{ t('mihomoWebUiUnavailable') }}</div>
          <div class="mt-1">{{ t('mihomoWebUiUnavailableHint') }}</div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="flex flex-col gap-1">
            <span class="font-medium">{{ t('mihomoWebUiControlBase') }}</span>
            <input
              id="mihomo-webui-control-base"
              v-model="manualBase"
              type="url"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full font-mono text-base-content input-sm"
              placeholder="http://127.0.0.1:8099/api/control"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-medium">{{ t('mihomoWebUiTokenInput') }}</span>
            <input
              id="mihomo-webui-token"
              v-model="manualToken"
              type="password"
              spellcheck="false"
              autocomplete="off"
              class="input-bordered input w-full font-mono text-base-content input-sm"
              @keyup.enter="connectManual"
            />
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            class="flex items-center gap-1.5"
            :loading="connecting"
            :disabled="connecting"
            @click="connectManual"
          >
            {{
              connecting ? t('mihomoWebUiConnecting') : t('mihomoWebUiConnect')
            }}
          </Button>
          <span class="inline-flex items-center gap-1 text-[0.7rem]">
            {{ t('mihomoWebUiOrOpen') }}
            <a
              href="http://127.0.0.1:8099/#/config"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              {{ t('mihomoWebUiOpenCompanion') }}
              <IconExternalLink :size="12" />
            </a>
          </span>
        </div>
        <div
          v-if="manualError"
          class="rounded-md border border-error/30 bg-error/10 px-2 py-1.5 text-error"
        >
          {{ manualError }}
        </div>
      </div>

      <template v-else>
        <div
          v-if="loading && !status"
          class="flex items-center gap-2 text-sm text-base-content/60"
        >
          <span class="loading loading-xs loading-spinner" />
          {{ t('mihomoWebUiLoading') }}
        </div>

        <template v-else-if="status">
          <div class="grid gap-3 sm:grid-cols-2">
            <div
              class="flex flex-col gap-1.5 rounded-xl border border-base-content/10 bg-base-200/50 p-3"
            >
              <div class="text-xs font-medium text-base-content/60">
                {{ t('mihomoWebUiServiceUrl') }}
              </div>
              <div class="flex items-center gap-1.5">
                <a
                  :href="status.serviceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="min-w-0 flex-1 truncate font-mono text-sm text-primary hover:underline"
                >
                  {{ status.serviceUrl }}
                </a>
                <Button
                  type="button"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base-content/50 transition-colors hover:bg-primary/15 hover:text-primary"
                  :title="t('copy')"
                  @click="copyValue(status.serviceUrl)"
                >
                  <IconCopy :size="14" />
                </Button>
                <a
                  :href="status.serviceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base-content/50 transition-colors hover:bg-primary/15 hover:text-primary"
                  :title="t('mihomoWebUiOpen')"
                >
                  <IconExternalLink :size="14" />
                </a>
              </div>
              <p class="text-[0.7rem] leading-relaxed text-base-content/50">
                {{ t('mihomoWebUiServiceUrlHint') }}
              </p>
            </div>

            <div
              class="flex flex-col gap-1.5 rounded-xl border border-base-content/10 bg-base-200/50 p-3"
            >
              <div class="text-xs font-medium text-base-content/60">
                {{ t('mihomoWebUiToken') }}
              </div>
              <div class="flex items-center gap-1.5">
                <code class="min-w-0 flex-1 truncate font-mono text-sm">
                  {{ displayedToken }}
                </code>
                <Button
                  v-if="hasToken"
                  type="button"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base-content/50 transition-colors hover:bg-primary/15 hover:text-primary"
                  :title="
                    tokenVisible
                      ? t('mihomoWebUiHideToken')
                      : t('mihomoWebUiShowToken')
                  "
                  @click="tokenVisible = !tokenVisible"
                >
                  <IconEyeOff v-if="tokenVisible" :size="14" />
                  <IconEye v-else :size="14" />
                </Button>
                <Button
                  v-if="hasToken"
                  type="button"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base-content/50 transition-colors hover:bg-primary/15 hover:text-primary"
                  :title="t('copy')"
                  @click="copyValue(status.token)"
                >
                  <IconCopy :size="14" />
                </Button>
              </div>
              <p class="text-[0.7rem] leading-relaxed text-base-content/50">
                {{ t('mihomoWebUiTokenHint') }}
              </p>
            </div>
          </div>

          <div
            class="flex flex-col gap-3 rounded-xl border border-base-content/10 bg-base-200/50 p-3"
          >
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="font-medium text-base-content/70">
                {{ t('mihomoWebUiCurrentConfig') }}
              </span>
              <code class="rounded bg-base-content/5 px-1.5 py-0.5 font-mono">
                external-ui: {{ status.uiDirName }}
              </code>
              <span
                v-if="status.deployed"
                class="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 font-medium text-success"
              >
                <IconCheck :size="12" />
                {{ t('mihomoWebUiWritten') }}
              </span>
            </div>

            <div class="flex items-center gap-2 text-xs text-base-content/60">
              <IconFileCode :size="14" class="shrink-0 opacity-60" />
              <code class="min-w-0 flex-1 truncate font-mono">
                {{ status.configJsPath }}
              </code>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                class="flex items-center justify-center gap-1.5 whitespace-nowrap"
                :loading="applying"
                :disabled="applying || !status.writable"
                @click="writeConfig"
              >
                {{
                  applying ? t('mihomoWebUiApplying') : t('mihomoWebUiApply')
                }}
              </Button>
              <span class="text-[0.7rem] leading-relaxed text-base-content/50">
                {{ t('mihomoWebUiApplyHint') }}
              </span>
            </div>

            <div
              v-if="!status.writable"
              class="flex flex-col gap-1 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
            >
              <div class="font-medium">{{ t('mihomoWebUiNotWritable') }}</div>
              <code class="font-mono text-[0.7rem] break-all">
                sudo chown -R $(whoami) "{{ status.uiDirPath }}"
              </code>
            </div>

            <div
              v-if="saved"
              class="flex flex-col gap-1 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
            >
              <div class="font-medium">{{ t('mihomoWebUiSaved') }}</div>
              <div>
                {{ t('mihomoWebUiRefreshHint', { url: status.uiUrl }) }}
              </div>
            </div>

            <div v-if="status.deployed" class="text-xs">
              <a
                :href="status.uiUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-primary hover:underline"
              >
                {{ t('mihomoWebUiOpenMihomo') }}: {{ status.uiUrl }}
                <IconExternalLink :size="12" />
              </a>
            </div>
          </div>
        </template>

        <div
          v-if="errorMessage"
          class="flex items-center justify-between gap-3 rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-xs text-error"
        >
          <span>{{ errorMessage }}</span>
          <Button
            v-if="!status"
            type="button"
            class="flex shrink-0 items-center gap-1 text-xs"
            @click="loadStatus"
          >
            <IconRefresh :size="13" />
            {{ t('retry') }}
          </Button>
        </div>
      </template>
    </div>
  </div>
</template>
