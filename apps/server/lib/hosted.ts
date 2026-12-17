import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createHostedControlApp,
  createMihomoValidator,
  HostedConfigService,
  MihomoApi,
  resolveMihomoEndpointFromFile,
} from '@metacubexd/companion'
import { serverEnv } from './supervisor'

export interface HostedRuntime {
  app: ReturnType<typeof createHostedControlApp>
  service: HostedConfigService
  defaultBackendURL: string
  token: string
}

let runtime: HostedRuntime | undefined

export function isHostedMode(): boolean {
  return Boolean(process.env.MIHOMO_CONFIG?.trim())
}

function findMihomoBinary(configured: string): string | undefined {
  const candidates = [
    process.env.MIHOMO_BIN,
    configured,
    '/opt/homebrew/bin/mihomo',
    '/opt/homebrew/opt/mihomo/bin/mihomo',
    '/usr/local/bin/mihomo',
    '/usr/bin/mihomo',
  ].filter((value): value is string => Boolean(value && value.trim()))
  return candidates.find((candidate) => existsSync(candidate))
}

function findUiDist(): string | undefined {
  const candidates = new Set<string>()
  if (process.env.UI_DIST) candidates.add(resolve(process.env.UI_DIST))
  // Nitro rewrites import.meta.url to file:///_entry.js inside bundled server
  // code, so resolve relative to the actual server entry argv[1] as well.
  const entry = process.argv[1]
  if (entry) {
    const serverDir = dirname(resolve(entry))
    candidates.add(resolve(serverDir, '../public'))
    candidates.add(resolve(serverDir, '../packages/ui/.output/public'))
  }
  for (const relativePath of [
    '../../../public',
    '../../../packages/ui/.output/public',
  ]) {
    try {
      candidates.add(
        resolve(fileURLToPath(new URL(relativePath, import.meta.url))),
      )
    } catch {
      // import.meta.url unavailable in some bundles
    }
  }
  candidates.add(resolve(process.cwd(), 'packages/ui/.output/public'))
  candidates.add(resolve(process.cwd(), 'apps/server/.output/public'))
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'index.html'))) return candidate
  }
  return undefined
}

export function getHostedRuntime(): HostedRuntime {
  if (runtime) return runtime
  const env = serverEnv()
  if (!env.hostedConfigPath) {
    throw new Error('hosted mode requires MIHOMO_CONFIG')
  }
  const configPath = resolve(env.hostedConfigPath)
  const homeDir = env.hostedHomeDir
    ? resolve(env.hostedHomeDir)
    : dirname(configPath)
  const endpoint = resolveMihomoEndpointFromFile(configPath)
  const baseUrl =
    env.hostedApiUrl || endpoint.baseUrl || 'http://127.0.0.1:9090'
  const secret =
    process.env.MIHOMO_SECRET !== undefined
      ? process.env.MIHOMO_SECRET
      : endpoint.secret
  const api = new MihomoApi({ baseUrl, secret })
  const binary = findMihomoBinary(env.mihomoBin)
  const validateCandidate = binary
    ? createMihomoValidator({ binaryPath: binary, homeDir })
    : undefined
  const service = new HostedConfigService({
    configPath,
    homeDir,
    api,
    backupDir: env.hostedBackupDir || undefined,
    validateCandidate,
    publicBaseUrl: env.hostedPublicBaseUrl || undefined,
    uiDist: findUiDist(),
  })
  const app = createHostedControlApp({
    service,
    token: env.controlToken,
    publicBaseUrl: env.hostedPublicBaseUrl || undefined,
  })
  runtime = {
    app,
    service,
    defaultBackendURL: baseUrl,
    token: env.controlToken,
  }
  return runtime
}

export function hostedRuntimeConfigScript(): string {
  const env = serverEnv()
  const runtimeConfig: Record<string, unknown> = {
    defaultBackendURL:
      env.defaultBackendURL || getHostedRuntime().defaultBackendURL,
  }
  if (env.controlToken) runtimeConfig.controlToken = env.controlToken
  if (env.githubToken) runtimeConfig.githubToken = env.githubToken
  return `window.__METACUBEXD_CONFIG__ = ${JSON.stringify(runtimeConfig)}\n`
}
