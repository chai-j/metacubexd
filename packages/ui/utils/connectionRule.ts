export const CONNECTION_RULE_TYPES = [
  'DOMAIN',
  'DOMAIN-SUFFIX',
  'DOMAIN-KEYWORD',
  'IP-CIDR',
  'IP-CIDR6',
  'PROCESS-NAME',
  'DST-PORT',
  'NETWORK',
] as const

export type ConnectionRuleType = (typeof CONNECTION_RULE_TYPES)[number]

export interface ConnectionRuleSource {
  host?: string
  sniffHost?: string
  destinationIP?: string
  destinationPort?: string
  process?: string
  processPath?: string
  network?: string
  type?: string
}

export interface ConnectionRuleSuggestion {
  type: ConnectionRuleType
  value: string
}

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/

function isIPv4(value: string): boolean {
  if (!IPV4_RE.test(value)) return false
  return value.split('.').every((part) => {
    const number = Number(part)
    return number >= 0 && number <= 255
  })
}

function isIPv6(value: string): boolean {
  return value.includes(':') && /^[0-9a-f:.]+$/i.test(value)
}

function stripHostDecorations(value: string): string {
  let host = value.trim()
  if (!host) return ''
  if (host.startsWith('[')) {
    const closing = host.indexOf(']')
    if (closing !== -1) return host.slice(1, closing)
  }
  // Strip a trailing :port only when the host is not a bare IPv6 address.
  const lastColon = host.lastIndexOf(':')
  if (lastColon !== -1 && host.indexOf(':') === lastColon) {
    const port = host.slice(lastColon + 1)
    if (/^\d+$/.test(port)) host = host.slice(0, lastColon)
  }
  return host.replace(/\.$/, '')
}

function processName(source: ConnectionRuleSource): string {
  const path = source.processPath?.trim()
  if (path) {
    const base = path.split(/[\\/]/).pop()
    if (base) return base
  }
  return source.process?.trim() ?? ''
}

/**
 * Pick a sensible starting rule for a runtime connection. The user can still
 * change the type/value/policy in the modal before saving.
 */
export function suggestRuleFromConnection(
  source: ConnectionRuleSource,
): ConnectionRuleSuggestion {
  const host = stripHostDecorations(
    source.sniffHost?.trim() || source.host?.trim() || '',
  )
  if (host) {
    if (isIPv4(host)) return { type: 'IP-CIDR', value: `${host}/32` }
    if (isIPv6(host)) return { type: 'IP-CIDR6', value: `${host}/128` }
    if (host.includes('.')) return { type: 'DOMAIN-SUFFIX', value: host }
    return { type: 'DOMAIN', value: host }
  }

  const destinationIP = stripHostDecorations(source.destinationIP ?? '')
  if (destinationIP) {
    if (isIPv4(destinationIP)) {
      return { type: 'IP-CIDR', value: `${destinationIP}/32` }
    }
    if (isIPv6(destinationIP)) {
      return { type: 'IP-CIDR6', value: `${destinationIP}/128` }
    }
  }

  const process = processName(source)
  if (process) return { type: 'PROCESS-NAME', value: process }

  const port = source.destinationPort?.trim()
  if (port && /^\d+$/.test(port)) return { type: 'DST-PORT', value: port }

  const network = (source.network || source.type || '').trim().toUpperCase()
  if (network) return { type: 'NETWORK', value: network }

  return { type: 'DOMAIN-SUFFIX', value: '' }
}

export function buildRuleLine(
  type: string,
  value: string,
  policy: string,
): string {
  return `${type.trim()},${value.trim()},${policy.trim()}`
}

export function validateRuleValue(
  type: ConnectionRuleType,
  value: string,
): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return 'value is required'
  if (trimmed.includes(',')) return 'value must not contain commas'
  if (type === 'IP-CIDR') {
    const [address, prefix] = trimmed.split('/')
    if (!address || !isIPv4(address) || !/^\d{1,2}$/.test(prefix ?? '')) {
      return 'enter an IPv4 CIDR such as 1.2.3.4/32'
    }
    const prefixNumber = Number(prefix)
    if (prefixNumber < 0 || prefixNumber > 32) return 'IPv4 prefix must be 0-32'
  }
  if (type === 'IP-CIDR6') {
    const [address, prefix] = trimmed.split('/')
    if (!address || !isIPv6(address) || !/^\d{1,3}$/.test(prefix ?? '')) {
      return 'enter an IPv6 CIDR such as 2001:db8::1/128'
    }
    const prefixNumber = Number(prefix)
    if (prefixNumber < 0 || prefixNumber > 128) {
      return 'IPv6 prefix must be 0-128'
    }
  }
  if (type === 'DST-PORT') {
    const port = Number(trimmed)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return 'port must be 1-65535'
    }
  }
  if (type === 'NETWORK' && !['TCP', 'UDP'].includes(trimmed.toUpperCase())) {
    return 'network must be TCP or UDP'
  }
  return undefined
}

export function normalizeRuleValue(
  type: ConnectionRuleType,
  value: string,
): string {
  const trimmed = value.trim()
  if (type === 'NETWORK') return trimmed.toUpperCase()
  if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX') {
    return trimmed.replace(/^\.+/, '').replace(/\.$/, '')
  }
  return trimmed
}
