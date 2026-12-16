import { Buffer } from 'node:buffer'
import { parse as parseYaml } from 'yaml'
import { parseShareLinks } from './share-links'

export interface SubscriptionProxySummary {
  name: string
  type: string
  server: string
  port: number
}

export type SubscriptionFormat = 'clash' | 'base64' | 'uri-list'

export interface ParsedSubscription {
  format: SubscriptionFormat
  proxies: Array<
    Record<string, unknown> & {
      name: string
      type: string
      server: string
      port: number
    }
  >
  errors: Array<{ line: number; input: string; message: string }>
}

export class SubscriptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SubscriptionError'
  }
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_USER_AGENT = 'clash-verge/v1.7.7'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeClashProxy(
  value: unknown,
): ParsedSubscription['proxies'][number] | undefined {
  if (!isRecord(value)) return undefined
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  const type = typeof value.type === 'string' ? value.type.trim() : ''
  const server = typeof value.server === 'string' ? value.server.trim() : ''
  const rawPort = value.port
  const port = Number(rawPort)
  if (
    !name ||
    !type ||
    !server ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535
  ) {
    return undefined
  }
  return {
    ...value,
    name,
    type,
    server,
    port,
  }
}

function parseClashProxies(content: string): ParsedSubscription | undefined {
  let parsed: unknown
  try {
    parsed = parseYaml(content, { merge: true })
  } catch {
    return undefined
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.proxies)) return undefined
  const proxies: ParsedSubscription['proxies'] = []
  const errors: ParsedSubscription['errors'] = []
  parsed.proxies.forEach((item, index) => {
    const proxy = normalizeClashProxy(item)
    if (proxy) proxies.push(proxy)
    else {
      errors.push({
        line: index + 1,
        input: '',
        message: 'proxy entry is missing name/type/server/port',
      })
    }
  })
  return { format: 'clash', proxies, errors }
}

function looksLikeBase64(value: string): boolean {
  const compact = value.replace(/\s+/g, '')
  if (compact.length < 8) return false
  if (!/^[\w+/=-]+$/.test(compact)) return false
  return compact.length % 4 !== 1
}

function decodeBase64Text(value: string): string | undefined {
  const compact = value
    .replace(/\s+/g, '')
    .replaceAll('-', '+')
    .replaceAll('_', '/')
  const padded = compact.padEnd(
    compact.length + ((4 - (compact.length % 4)) % 4),
    '=',
  )
  try {
    const decoded = Buffer.from(padded, 'base64').toString('utf8')
    const printable = [...decoded].filter(
      (character) =>
        character === '\n' ||
        character === '\r' ||
        character === '\t' ||
        (character >= ' ' && character !== '�'),
    ).length
    if (!decoded.trim() || printable / decoded.length < 0.9) return undefined
    return decoded
  } catch {
    return undefined
  }
}

/**
 * Parse subscription response bodies in the formats commonly returned by
 * providers: Clash proxies YAML, base64-encoded URI lists, and plain URI lists.
 */
export function parseSubscriptionContent(content: string): ParsedSubscription {
  const trimmed = content.replace(/^\uFEFF/, '').trim()
  if (!trimmed) throw new SubscriptionError('empty subscription response')

  // JSON containing a Clash-style proxies array.
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      const fromJson = parseClashProxies(trimmed)
      if (fromJson) return fromJson
      if (Array.isArray(parsed) && parsed.every(isRecord)) {
        const proxies = parsed
          .map((item) => normalizeClashProxy(item))
          .filter(
            (item): item is ParsedSubscription['proxies'][number] => !!item,
          )
        if (proxies.length) {
          return { format: 'clash', proxies, errors: [] }
        }
      }
    } catch {
      // Fall through to other formats.
    }
  }

  // Clash YAML (full config or provider file).
  if (
    /^\s*(?:proxies\s*:|proxy-groups\s*:|port\s*:|mixed-port\s*:)/m.test(
      trimmed,
    )
  ) {
    const parsed = parseClashProxies(trimmed)
    if (parsed) return parsed
  }

  // Plain URI list.
  if (trimmed.includes('://')) {
    const { proxies, errors } = parseShareLinks(trimmed)
    if (proxies.length || errors.length) {
      return { format: 'uri-list', proxies, errors }
    }
  }

  // Base64-encoded URI list.
  if (looksLikeBase64(trimmed)) {
    const decoded = decodeBase64Text(trimmed)
    if (decoded && decoded.includes('://')) {
      const { proxies, errors } = parseShareLinks(decoded)
      if (proxies.length || errors.length) {
        return { format: 'base64', proxies, errors }
      }
    }
  }

  // Last try: maybe YAML did not match the quick pre-check above.
  const parsed = parseClashProxies(trimmed)
  if (parsed && parsed.proxies.length) return parsed

  throw new SubscriptionError(
    'unsupported subscription format (expected Clash YAML or proxy URI list)',
  )
}

export function summarizeProxies(
  proxies: Array<Record<string, unknown>>,
): SubscriptionProxySummary[] {
  return proxies.map((proxy) => ({
    name: String(proxy.name ?? ''),
    type: String(proxy.type ?? ''),
    server: String(proxy.server ?? ''),
    port: Number(proxy.port ?? 0),
  }))
}

export interface FetchSubscriptionOptions {
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
  maxBytes?: number
  userAgent?: string
}

function validateSubscriptionUrl(input: string): URL {
  const trimmed = input.trim()
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new SubscriptionError('invalid subscription URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SubscriptionError('subscription URL must use http or https')
  }
  return url
}

export async function fetchSubscriptionText(
  input: string,
  options: FetchSubscriptionOptions = {},
): Promise<string> {
  const url = validateSubscriptionUrl(input)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      headers: {
        'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
        Accept: '*/*',
      },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new SubscriptionError(
        `subscription request failed: HTTP ${response.status}`,
      )
    }
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new SubscriptionError('subscription response is too large')
    }
    return text
  } catch (error) {
    if (error instanceof SubscriptionError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new SubscriptionError('subscription request timed out')
    }
    throw new SubscriptionError(
      error instanceof Error ? error.message : 'subscription request failed',
    )
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchSubscription(
  input: string,
  options: FetchSubscriptionOptions = {},
): Promise<ParsedSubscription> {
  const text = await fetchSubscriptionText(input, options)
  return parseSubscriptionContent(text)
}
