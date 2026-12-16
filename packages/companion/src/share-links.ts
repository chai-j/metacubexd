/**
 * Minimal share-link to Mihomo proxy-object converters.
 *
 * Supports the common proxy URI schemes accepted by Clash/Mihomo clients:
 * ss, vmess, vless, trojan, hysteria, hysteria2/hy2, tuic, anytls,
 * socks5/socks and http/https. Parsing is intentionally dependency-free
 * and produces plain Mihomo `proxies:` entries.
 */
import { Buffer } from 'node:buffer'

export interface MihomoProxy {
  name: string
  type: string
  server: string
  port: number
  [key: string]: unknown
}

export interface ParsedShareLinks {
  proxies: MihomoProxy[]
  errors: Array<{ line: number; input: string; message: string }>
}

export class ShareLinkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShareLinkError'
  }
}

function base64Decode(value: string): string {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/').trim()
  if (!normalized) throw new ShareLinkError('empty base64 payload')
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    '=',
  )
  const decoded = Buffer.from(padded, 'base64').toString('utf8')
  if (!decoded) throw new ShareLinkError('invalid base64 payload')
  return decoded
}

function tryDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parsePort(value: unknown, fallback?: number): number {
  const raw = value === undefined || value === null ? '' : String(value).trim()
  if (!raw && fallback !== undefined) return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new ShareLinkError(`invalid port: ${String(value)}`)
  }
  return port
}

function parseHost(value: string): { host: string; portText: string } {
  const trimmed = value.trim()
  if (trimmed.startsWith('[')) {
    const closing = trimmed.indexOf(']')
    if (closing === -1) throw new ShareLinkError('invalid IPv6 host')
    const address = trimmed.slice(1, closing)
    const rest = trimmed.slice(closing + 1)
    if (!rest.startsWith(':')) throw new ShareLinkError('missing port')
    return { host: address, portText: rest.slice(1) }
  }
  const separator = trimmed.lastIndexOf(':')
  if (separator === -1) throw new ShareLinkError('missing port')
  return {
    host: trimmed.slice(0, separator),
    portText: trimmed.slice(separator + 1),
  }
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function isTruthy(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') return false
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

function splitAlpn(value: string | undefined): string[] | undefined {
  if (!value) return undefined
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length ? items : undefined
}

function decodeFragmentName(input: string): {
  body: string
  name?: string
} {
  const hashIndex = input.indexOf('#')
  if (hashIndex === -1) return { body: input }
  const name = nonEmpty(tryDecodeURIComponent(input.slice(hashIndex + 1)))
  return { body: input.slice(0, hashIndex), name }
}

function defaultName(type: string, server: string, port: number): string {
  return `${type}-${server}:${port}`
}

function parseQueryParameters(url: URL): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of url.searchParams) {
    if (!(key in result)) result[key] = value
  }
  return result
}

function applyTransport(
  proxy: MihomoProxy,
  network: string | undefined,
  options: {
    host?: string
    path?: string
    serviceName?: string
    mode?: string
  },
): void {
  const transport = (network || 'tcp').toLowerCase()
  if (transport === 'ws' || transport === 'websocket') {
    proxy.network = 'ws'
    const headers: Record<string, string> = {}
    if (options.host) headers.Host = options.host
    proxy['ws-opts'] = {
      path: options.path || '/',
      ...(Object.keys(headers).length ? { headers } : {}),
    }
    return
  }
  if (transport === 'grpc') {
    proxy.network = 'grpc'
    proxy['grpc-opts'] = {
      'grpc-service-name': options.serviceName || options.path || '',
    }
    return
  }
  if (transport === 'h2' || transport === 'http' || transport === 'h2c') {
    proxy.network = 'http'
    proxy['http-opts'] = {
      method: 'GET',
      path: [options.path || '/'],
      ...(options.host ? { headers: { Host: [options.host] } } : {}),
    }
    return
  }
  if (transport === 'tcp') {
    if (options.mode === 'http') {
      proxy.network = 'http'
      proxy['http-opts'] = {
        method: 'GET',
        path: [options.path || '/'],
        ...(options.host ? { headers: { Host: [options.host] } } : {}),
      }
    }
    return
  }
  // Pass through unknown transport names for Mihomo to validate.
  proxy.network = transport
}

function parsePluginOptions(plugin: string): {
  plugin: string
  'plugin-opts': Record<string, unknown>
} {
  const [rawName, ...parts] = plugin.split(';')
  const name = (rawName || '').trim()
  const opts: Record<string, unknown> = {}
  for (const part of parts) {
    const index = part.indexOf('=')
    if (index === -1) {
      if (part.trim()) opts[part.trim()] = true
      continue
    }
    opts[part.slice(0, index).trim()] = part.slice(index + 1).trim()
  }
  if (name === 'obfs-local' || name === 'simple-obfs') {
    const mapped: Record<string, unknown> = {}
    if (opts.obfs) mapped.mode = opts.obfs
    if (opts['obfs-host']) mapped.host = opts['obfs-host']
    return { plugin: 'obfs', 'plugin-opts': mapped }
  }
  if (name === 'v2ray-plugin') {
    const mapped: Record<string, unknown> = {}
    if (opts.mode) mapped.mode = opts.mode
    if (opts.host) mapped.host = opts.host
    if (opts.path) mapped.path = opts.path
    if (isTruthy(opts.tls)) mapped.tls = true
    if (opts.mux !== undefined) mapped.mux = isTruthy(opts.mux)
    return { plugin: 'v2ray-plugin', 'plugin-opts': mapped }
  }
  return { plugin: name, 'plugin-opts': opts }
}

function parseSS(input: string, nameHint?: string): MihomoProxy {
  const { body: withoutName, name: fragmentName } = decodeFragmentName(input)
  let body = withoutName.slice('ss://'.length)
  let query = ''
  const queryIndex = body.indexOf('?')
  if (queryIndex !== -1) {
    query = body.slice(queryIndex + 1)
    body = body.slice(0, queryIndex)
  }
  // Strip a trailing slash commonly present in SIP002 links.
  body = body.replace(/\/$/, '')

  // SIP002: userinfo is either base64(method:password) or percent-encoded
  // method:password, followed by @host:port.
  let userInfo = ''
  let endpoint = ''
  const atIndex = body.lastIndexOf('@')
  if (atIndex !== -1) {
    userInfo = body.slice(0, atIndex)
    endpoint = body.slice(atIndex + 1)
  } else {
    const decoded = base64Decode(body)
    const decodedAtIndex = decoded.lastIndexOf('@')
    if (decodedAtIndex === -1) throw new ShareLinkError('invalid ss link')
    userInfo = decoded.slice(0, decodedAtIndex)
    endpoint = decoded.slice(decodedAtIndex + 1)
  }

  let credentials = tryDecodeURIComponent(userInfo)
  if (!credentials.includes(':')) {
    try {
      credentials = base64Decode(userInfo)
    } catch {
      throw new ShareLinkError('invalid ss credentials')
    }
  }
  const separator = credentials.indexOf(':')
  if (separator === -1) throw new ShareLinkError('invalid ss credentials')
  const cipher = credentials.slice(0, separator).trim()
  const password = credentials.slice(separator + 1)
  if (!cipher || !password) throw new ShareLinkError('invalid ss credentials')

  const { host, portText } = parseHost(endpoint)
  const port = parsePort(portText)
  if (!host) throw new ShareLinkError('missing server')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('ss', host, port),
    type: 'ss',
    server: host,
    port,
    cipher,
    password,
    udp: true,
  }
  if (query) {
    const params = new URLSearchParams(query)
    const plugin = params.get('plugin')
    if (plugin) Object.assign(proxy, parsePluginOptions(plugin))
  }
  return proxy
}

function parseVmess(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const payload = body.slice('vmess://'.length)
  if (payload.includes('@')) {
    // Non-standard URI-style vmess.
    const url = new URL(body.replace(/^vmess:\/\//, 'http://'))
    const params = parseQueryParameters(url)
    const proxy: MihomoProxy = {
      name: nameHint || fragmentName || defaultName('vmess', url.hostname, 0),
      type: 'vmess',
      server: url.hostname,
      port: parsePort(url.port),
      uuid: tryDecodeURIComponent(url.username),
      alterId: 0,
      cipher:
        params.encryption && params.encryption !== 'none'
          ? params.encryption
          : 'auto',
      udp: true,
    }
    proxy.name =
      nameHint ||
      fragmentName ||
      defaultName('vmess', url.hostname, proxy.port as number)
    if (params.security === 'tls' || params.security === 'reality') {
      proxy.tls = true
      if (params.sni) proxy.servername = params.sni
    }
    applyTransport(proxy, params.type, {
      host: params.host,
      path: params.path,
      serviceName: params.serviceName,
      mode: params.headerType,
    })
    return proxy
  }

  let json: Record<string, unknown>
  try {
    json = JSON.parse(base64Decode(payload)) as Record<string, unknown>
  } catch {
    throw new ShareLinkError('invalid vmess payload')
  }
  const server = nonEmpty(json.add)
  if (!server) throw new ShareLinkError('vmess link is missing add')
  const port = parsePort(json.port)
  const uuid = nonEmpty(json.id)
  if (!uuid) throw new ShareLinkError('vmess link is missing id')
  const name =
    nameHint ||
    fragmentName ||
    nonEmpty(json.ps) ||
    defaultName('vmess', server, port)
  const proxy: MihomoProxy = {
    name,
    type: 'vmess',
    server,
    port,
    uuid,
    alterId: Number(json.aid) || 0,
    cipher: nonEmpty(json.scy) || 'auto',
    udp: true,
  }
  if (isTruthy(json.tls) || json.tls === 'tls') {
    proxy.tls = true
    const servername = nonEmpty(json.sni)
    if (servername) proxy.servername = servername
  }
  const network = nonEmpty(json.net) || 'tcp'
  applyTransport(proxy, network, {
    host: nonEmpty(json.host),
    path: nonEmpty(json.path),
    mode: nonEmpty(json.type),
  })
  const alpn = splitAlpn(nonEmpty(json.alpn))
  if (alpn) proxy.alpn = alpn
  return proxy
}

function parseVless(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const uuid = tryDecodeURIComponent(url.username)
  if (!uuid) throw new ShareLinkError('vless link is missing uuid')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('vless', server, port),
    type: 'vless',
    server,
    port,
    uuid,
    udp: true,
  }
  if (params.flow) proxy.flow = params.flow
  if (params.encryption && params.encryption !== 'none') {
    proxy.encryption = params.encryption
  }
  const security = (params.security || '').toLowerCase()
  if (security === 'tls' || security === 'reality') {
    proxy.tls = true
    const servername = params.sni || params.peer || params.host
    if (servername) proxy.servername = servername
    if (params.fp) proxy['client-fingerprint'] = params.fp
    if (isTruthy(params.allowInsecure) || isTruthy(params.insecure)) {
      proxy['skip-cert-verify'] = true
    }
    if (security === 'reality') {
      if (params.pbk) {
        proxy['reality-opts'] = {
          'public-key': params.pbk,
          ...(params.sid ? { 'short-id': params.sid } : {}),
          ...(params.spx ? { 'spider-x': params.spx } : {}),
        }
      }
    }
    const alpn = splitAlpn(params.alpn)
    if (alpn) proxy.alpn = alpn
  }
  applyTransport(proxy, params.type || 'tcp', {
    host: params.host,
    path: params.path,
    serviceName: params.serviceName || params['service-name'],
    mode: params.headerType,
  })
  return proxy
}

function parseTrojan(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const password = tryDecodeURIComponent(url.username || url.password)
  if (!password) throw new ShareLinkError('trojan link is missing password')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('trojan', server, port),
    type: 'trojan',
    server,
    port,
    password,
    udp: true,
  }
  const sni = params.sni || params.peer
  if (sni) proxy.sni = sni
  if (
    isTruthy(params.allowInsecure) ||
    isTruthy(params.insecure) ||
    isTruthy(params.skipCertVerify)
  ) {
    proxy['skip-cert-verify'] = true
  }
  if (params.fp) proxy['client-fingerprint'] = params.fp
  const alpn = splitAlpn(params.alpn)
  if (alpn) proxy.alpn = alpn
  applyTransport(proxy, params.type || 'tcp', {
    host: params.host,
    path: params.path,
    serviceName: params.serviceName,
    mode: params.headerType,
  })
  return proxy
}

function parseHysteria2(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body.replace(/^hy2:\/\//, 'hysteria2://'))
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const password = tryDecodeURIComponent(
    url.username
      ? `${url.username}${url.password ? `:${url.password}` : ''}`
      : '',
  )
  if (!password) throw new ShareLinkError('hysteria2 link is missing auth')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('hysteria2', server, port),
    type: 'hysteria2',
    server,
    port,
    password,
    udp: true,
  }
  if (params.sni) proxy.sni = params.sni
  if (isTruthy(params.insecure) || isTruthy(params.allowInsecure)) {
    proxy['skip-cert-verify'] = true
  }
  if (params.obfs) proxy.obfs = params.obfs
  if (params['obfs-password']) proxy['obfs-password'] = params['obfs-password']
  if (params.up) proxy.up = params.up
  if (params.down) proxy.down = params.down
  const alpn = splitAlpn(params.alpn)
  if (alpn) proxy.alpn = alpn
  return proxy
}

function parseHysteria(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('hysteria', server, port),
    type: 'hysteria',
    server,
    port,
    udp: true,
  }
  const auth = params.auth || params.authstr || params['auth-str']
  if (auth) proxy['auth-str'] = auth
  if (params.peer || params.sni) proxy.sni = params.peer || params.sni
  if (isTruthy(params.insecure) || isTruthy(params.allowInsecure)) {
    proxy['skip-cert-verify'] = true
  }
  if (params.upmbps) proxy.up = params.upmbps
  if (params.downmbps) proxy.down = params.downmbps
  const alpn = splitAlpn(params.alpn)
  if (alpn) proxy.alpn = alpn
  return proxy
}

function parseTuic(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const uuid = tryDecodeURIComponent(url.username)
  const password = tryDecodeURIComponent(url.password)
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('tuic', server, port),
    type: 'tuic',
    server,
    port,
    uuid,
    password,
    udp: true,
  }
  if (params.congestion_control) {
    proxy['congestion-controller'] = params.congestion_control
  }
  if (params.udp_relay_mode) proxy['udp-relay-mode'] = params.udp_relay_mode
  if (params.sni) proxy.sni = params.sni
  if (isTruthy(params.allow_insecure) || isTruthy(params.insecure)) {
    proxy['skip-cert-verify'] = true
  }
  const alpn = splitAlpn(params.alpn)
  if (alpn) proxy.alpn = alpn
  return proxy
}

function parseAnytls(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const params = parseQueryParameters(url)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const password = tryDecodeURIComponent(url.username || url.password)
  if (!password) throw new ShareLinkError('anytls link is missing password')
  const proxy: MihomoProxy = {
    name: nameHint || fragmentName || defaultName('anytls', server, port),
    type: 'anytls',
    server,
    port,
    password,
    sni: params.sni || server,
    udp: true,
  }
  if (isTruthy(params.insecure) || isTruthy(params.allowInsecure)) {
    proxy['skip-cert-verify'] = true
  }
  if (params.fp) proxy['client-fingerprint'] = params.fp
  const alpn = splitAlpn(params.alpn)
  if (alpn) proxy.alpn = alpn
  return proxy
}

function parseSocksOrHttp(input: string, nameHint?: string): MihomoProxy {
  const { body, name: fragmentName } = decodeFragmentName(input)
  const url = new URL(body)
  const server = url.hostname
  const port = parsePort(url.port)
  if (!server) throw new ShareLinkError('missing server')
  const isHttps = url.protocol === 'https:'
  const isSocks =
    url.protocol === 'socks:' ||
    url.protocol === 'socks5:' ||
    url.protocol === 'socks5h:'
  let username = tryDecodeURIComponent(url.username)
  let password = tryDecodeURIComponent(url.password)
  // Some socks5 exports encode user:pass in base64 as the username.
  if (isSocks && username && !password && !username.includes(':')) {
    try {
      const decoded = base64Decode(username)
      if (decoded.includes(':')) {
        const index = decoded.indexOf(':')
        username = decoded.slice(0, index)
        password = decoded.slice(index + 1)
      }
    } catch {
      // Not base64 — leave as a plain username.
    }
  }
  const type = isSocks ? 'socks5' : 'http'
  const proxy: MihomoProxy = {
    name:
      nameHint ||
      fragmentName ||
      defaultName(
        isSocks ? 'socks5' : isHttps ? 'https' : 'http',
        server,
        port,
      ),
    type,
    server,
    port,
  }
  if (username) proxy.username = username
  if (password) proxy.password = password
  if (isSocks) proxy.udp = true
  if (isHttps) proxy.tls = true
  const params = parseQueryParameters(url)
  if (isTruthy(params.insecure) || isTruthy(params.allowInsecure)) {
    proxy['skip-cert-verify'] = true
  }
  return proxy
}

const SUPPORTED_SCHEMES = new Set([
  'ss',
  'vmess',
  'vless',
  'trojan',
  'hysteria',
  'hysteria2',
  'hy2',
  'tuic',
  'anytls',
  'socks',
  'socks5',
  'socks5h',
  'http',
  'https',
])

export function isShareLink(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  const scheme = trimmed.slice(0, trimmed.indexOf(':')).toLowerCase()
  return SUPPORTED_SCHEMES.has(scheme)
}

export function parseShareLink(input: string, nameHint?: string): MihomoProxy {
  const trimmed = input.trim()
  if (!trimmed) throw new ShareLinkError('empty share link')
  const scheme = trimmed.slice(0, trimmed.indexOf(':')).toLowerCase()
  if (!SUPPORTED_SCHEMES.has(scheme)) {
    throw new ShareLinkError(`unsupported protocol: ${scheme || 'unknown'}`)
  }
  switch (scheme) {
    case 'ss':
      return parseSS(trimmed, nameHint)
    case 'vmess':
      return parseVmess(trimmed, nameHint)
    case 'vless':
      return parseVless(trimmed, nameHint)
    case 'trojan':
      return parseTrojan(trimmed, nameHint)
    case 'hysteria2':
    case 'hy2':
      return parseHysteria2(trimmed, nameHint)
    case 'hysteria':
      return parseHysteria(trimmed, nameHint)
    case 'tuic':
      return parseTuic(trimmed, nameHint)
    case 'anytls':
      return parseAnytls(trimmed, nameHint)
    case 'socks':
    case 'socks5':
    case 'socks5h':
    case 'http':
    case 'https':
      return parseSocksOrHttp(trimmed, nameHint)
    default:
      throw new ShareLinkError(`unsupported protocol: ${scheme || 'unknown'}`)
  }
}

/** Parse newline-separated share links, collecting per-line errors. */
export function parseShareLinks(text: string): ParsedShareLinks {
  const proxies: MihomoProxy[] = []
  const errors: ParsedShareLinks['errors'] = []
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  for (const [index, line] of lines.entries()) {
    try {
      proxies.push(parseShareLink(line))
    } catch (error) {
      errors.push({
        line: index + 1,
        input: line,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { proxies, errors }
}

/** Ensure every proxy name is unique within a provider payload. */
export function dedupeProxyNames(proxies: MihomoProxy[]): MihomoProxy[] {
  const seen = new Map<string, number>()
  return proxies.map((proxy) => {
    const base =
      proxy.name.trim() || defaultName(proxy.type, proxy.server, proxy.port)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0
      ? { ...proxy, name: base }
      : { ...proxy, name: `${base} (${count + 1})` }
  })
}
