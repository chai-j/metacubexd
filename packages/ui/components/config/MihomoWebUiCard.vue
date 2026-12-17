<script setup lang="ts">
import type { HostedMihomoWebUiStatus } from '~/composables/useControlApi'
import {
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconGlobe,
  IconRefresh,
} from '@tabler/icons-vue'
import { toast } from 'vue-sonner'
import Button from '~/components/Button.vue'
import { useHostedConfig } from '~/composables/useHostedConfig'
import { controlErrorMessage } from '~/utils/controlError'

const { t } = useI18n()
const hosted = useHostedConfig()

const status = ref<HostedMihomoWebUiStatus | null>(null)
const uiName = ref('ui-fork')
const uiNameTouched = ref(false)
const loading = ref(false)
const applying = ref(false)
const errorMessage = ref('')
const saved = ref(false)
const tokenVisible = ref(false)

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
  loading.value = true
  errorMessage.value = ''
  try {
    const next = await hosted.getMihomoWebUi()
    status.value = next
    if (!uiNameTouched.value) {
      uiName.value =
        next.externalUi && next.externalUi !== 'ui'
          ? next.externalUi
          : 'ui-fork'
    }
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    loading.value = false
  }
}

watch(uiName, () => {
  uiNameTouched.value = true
  saved.value = false
})

async function applyWebUi() {
  if (applying.value) return
  const name = uiName.value.trim()
  if (!name || name === '.' || name === '..' || !/^[\w.-]+$/.test(name)) {
    errorMessage.value = t('mihomoWebUiInvalidName')
    return
  }
  applying.value = true
  errorMessage.value = ''
  saved.value = false
  try {
    const next = await hosted.configureMihomoWebUi(name)
    status.value = next
    saved.value = true
    toast.success(t('mihomoWebUiSaved'))
  } catch (error) {
    errorMessage.value = controlErrorMessage(error)
  } finally {
    applying.value = false
  }
}

onMounted(() => {
  void loadStatus()
})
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
              external-ui: {{ status.externalUi || t('mihomoWebUiNotSet') }}
            </code>
            <code class="rounded bg-base-content/5 px-1.5 py-0.5 font-mono">
              external-ui-url:
              {{
                status.externalUiUrl
                  ? t('mihomoWebUiUrlWillRemove')
                  : t('mihomoWebUiNotSet')
              }}
            </code>
            <span
              v-if="status.deployed"
              class="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 font-medium text-success"
            >
              <IconCheck :size="12" />
              {{ t('mihomoWebUiDeployed') }}
            </span>
          </div>

          <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
              <label
                class="text-xs font-medium text-base-content/60"
                for="mihomo-webui-dir"
              >
                {{ t('mihomoWebUiDirLabel') }}
              </label>
              <input
                id="mihomo-webui-dir"
                v-model="uiName"
                type="text"
                spellcheck="false"
                autocomplete="off"
                class="input-bordered input w-full font-mono input-sm"
                placeholder="ui-fork"
              />
            </div>
            <Button
              type="button"
              class="flex items-center justify-center gap-1.5 whitespace-nowrap"
              :loading="applying"
              :disabled="applying || !status.uiDistAvailable"
              @click="applyWebUi"
            >
              {{ applying ? t('mihomoWebUiApplying') : t('mihomoWebUiApply') }}
            </Button>
          </div>

          <p class="text-[0.7rem] leading-relaxed text-base-content/50">
            {{ t('mihomoWebUiDirHint') }}
          </p>

          <div
            v-if="saved"
            class="flex flex-col gap-1 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
          >
            <div class="font-medium">{{ t('mihomoWebUiSaved') }}</div>
            <div>{{ t('mihomoWebUiRestartHint', { url: status.uiUrl }) }}</div>
          </div>
          <p v-else class="text-[0.7rem] leading-relaxed text-base-content/50">
            {{ t('mihomoWebUiApplyHint') }}
          </p>

          <p v-if="!status.uiDistAvailable" class="text-xs text-warning">
            {{ t('mihomoWebUiNoDist') }}
          </p>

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
    </div>
  </div>
</template>
