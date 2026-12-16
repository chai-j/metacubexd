import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'

export class MihomoApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'MihomoApiError'
  }
}

export interface MihomoApiOptions {
  baseUrl: string
  secret?: string
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
}

export interface ReloadConfigOptions {
  configPath: string
  homeDir: string
}

function normalizeControllerBase(value: string): string {
  let base = value.trim()
  if (!/^https?:\/\//i.test(base)) base = `http://${base}`
  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new MihomoApiError(`invalid external-controller address: ${value}`)
  }
  if (
    url.hostname === '0.0.0.0' ||
    url.hostname === '::' ||
    url.hostname === '[::]'
  ) {
    url.hostname = '127.0.0.1'
  }
  return url.origin
}

function normalizeListenHost(name: string): string {
  return name === '0.0.0.0' || name === '::' ? '127.0.0.1' : name
}

/** Derive the reachable Clash API base and secret from a mihomo YAML object. */
export function resolveMihomoEndpoint(config: Record<string, unknown>): {
  baseUrl?: string
  secret?: string
} {
  const secret =
    typeof config.secret === 'string' && config.secret
      ? config.secret
      : undefined
  const controller = config['external-controller']
  if (typeof controller === 'string' && controller.trim()) {
    try {
      const normalized = controller.trim()
      const withScheme = /^https?:\/\//i.test(normalized)
        ? normalized
        : `http://${normalized}`
      const url = new URL(withScheme)
      url.hostname = normalizeListenHost(url.hostname)
      return { baseUrl: url.origin, secret }
    } catch {
      return { secret }
    }
  }
  return { secret }
}

/** Read external-controller/secret from an existing mihomo config file. */
export function resolveMihomoEndpointFromFile(configPath: string): {
  baseUrl?: string
  secret?: string
} {
  try {
    const parsed = parse(readFileSync(configPath, 'utf8'), {
      merge: true,
    }) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return resolveMihomoEndpoint(parsed as Record<string, unknown>)
    }
  } catch {
    // The service will report a proper read/parse error when it is used.
  }
  return {}
}

export class MihomoApi {
  readonly baseUrl: string
  private readonly secret: string
  private readonly fetchImpl: typeof globalThis.fetch
  private readonly timeoutMs: number

  constructor(options: MihomoApiOptions) {
    this.baseUrl = normalizeControllerBase(options.baseUrl)
    this.secret = options.secret ?? ''
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? 20_000
  }

  private async request(
    path: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<Response> {
    const controller = new AbortController()
    const timeout = setTimeout(
      () => controller.abort(),
      init.timeoutMs ?? this.timeoutMs,
    )
    try {
      const headers = new Headers(init.headers)
      if (this.secret) headers.set('Authorization', `Bearer ${this.secret}`)
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new MihomoApiError('request to mihomo controller timed out')
      }
      throw new MihomoApiError(
        error instanceof Error
          ? error.message
          : 'mihomo controller request failed',
      )
    } finally {
      clearTimeout(timeout)
    }
  }

  async reloadConfig(options: ReloadConfigOptions): Promise<void> {
    const defaultPath = resolve(options.homeDir, 'config.yaml')
    const isDefaultConfig = resolve(options.configPath) === defaultPath
    const body = isDefaultConfig
      ? { path: '', payload: '' }
      : { path: resolve(options.configPath), payload: '' }
    let response = await this.request('/configs?force=true', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok && !isDefaultConfig && response.status === 400) {
      const message = await response.text().catch(() => '')
      if (/safe|path/i.test(message)) {
        // The kernel refuses files outside HomeDir unless SAFE_PATHS includes
        // them. Retry with the kernel's own default config path only when the
        // resolved path matches it; otherwise surface an actionable error.
        throw new MihomoApiError(
          `mihomo rejected config path (${message.trim() || 'unsafe path'}). ` +
            'Add the config directory to SAFE_PATHS or place config.yaml in the kernel home directory.',
          400,
        )
      }
      response = await this.request('/configs?force=true', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: '', payload: '' }),
      })
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new MihomoApiError(
        `mihomo reload failed: HTTP ${response.status}${text ? ` ${text.slice(0, 500)}` : ''}`,
        response.status,
      )
    }
  }

  async updateProxyProvider(name: string): Promise<void> {
    const response = await this.request(
      `/providers/proxies/${encodeURIComponent(name)}`,
      { method: 'PUT' },
    )
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new MihomoApiError(
        `provider update failed: HTTP ${response.status}${text ? ` ${text.slice(0, 300)}` : ''}`,
        response.status,
      )
    }
  }

  async updateRuleProvider(name: string): Promise<void> {
    const response = await this.request(
      `/providers/rules/${encodeURIComponent(name)}`,
      { method: 'PUT' },
    )
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new MihomoApiError(
        `rule provider update failed: HTTP ${response.status}${text ? ` ${text.slice(0, 300)}` : ''}`,
        response.status,
      )
    }
  }

  async getVersion(): Promise<string | undefined> {
    const response = await this.request('/version')
    if (!response.ok) return undefined
    const body = (await response.json().catch(() => null)) as {
      version?: string
    } | null
    return body?.version
  }
}
