import { describe, expect, it } from 'vitest'
import {
  buildRuleLine,
  normalizeRuleValue,
  suggestRuleFromConnection,
  validateRuleValue,
} from '../connectionRule'

describe('connectionRule', () => {
  it('suggests a DOMAIN-SUFFIX rule for host connections', () => {
    expect(
      suggestRuleFromConnection({
        host: 'chatgpt.com',
        destinationIP: '1.2.3.4',
      }),
    ).toEqual({ type: 'DOMAIN-SUFFIX', value: 'chatgpt.com' })
  })

  it('prefers the sniffed host over the raw host', () => {
    expect(
      suggestRuleFromConnection({
        host: '1.2.3.4',
        sniffHost: 'api.anthropic.com',
      }),
    ).toEqual({ type: 'DOMAIN-SUFFIX', value: 'api.anthropic.com' })
  })

  it('suggests IP-CIDR/IP-CIDR6 when only an IP is known', () => {
    expect(suggestRuleFromConnection({ destinationIP: '8.8.8.8' })).toEqual({
      type: 'IP-CIDR',
      value: '8.8.8.8/32',
    })
    expect(suggestRuleFromConnection({ destinationIP: '2001:db8::1' })).toEqual(
      { type: 'IP-CIDR6', value: '2001:db8::1/128' },
    )
  })

  it('falls back to process, port and network', () => {
    expect(
      suggestRuleFromConnection({
        processPath: '/Applications/Claude.app/Claude',
      }),
    ).toEqual({ type: 'PROCESS-NAME', value: 'Claude' })
    expect(suggestRuleFromConnection({ destinationPort: '443' })).toEqual({
      type: 'DST-PORT',
      value: '443',
    })
    expect(suggestRuleFromConnection({ network: 'udp' })).toEqual({
      type: 'NETWORK',
      value: 'UDP',
    })
  })

  it('strips trailing ports and IPv6 brackets from hosts', () => {
    expect(suggestRuleFromConnection({ host: 'example.com:443' })).toEqual({
      type: 'DOMAIN-SUFFIX',
      value: 'example.com',
    })
    expect(suggestRuleFromConnection({ host: '[2001:db8::2]:443' })).toEqual({
      type: 'IP-CIDR6',
      value: '2001:db8::2/128',
    })
  })

  it('builds and validates rule lines', () => {
    expect(buildRuleLine('DOMAIN-SUFFIX', 'chatgpt.com', 'AI')).toBe(
      'DOMAIN-SUFFIX,chatgpt.com,AI',
    )
    expect(validateRuleValue('DOMAIN-SUFFIX', 'chatgpt.com')).toBeUndefined()
    expect(validateRuleValue('DOMAIN', '')).toBeTruthy()
    expect(validateRuleValue('DOMAIN', 'a,b')).toBeTruthy()
    expect(validateRuleValue('IP-CIDR', '1.2.3.4/32')).toBeUndefined()
    expect(validateRuleValue('IP-CIDR', '1.2.3.4')).toBeTruthy()
    expect(validateRuleValue('IP-CIDR', '999.1.1.1/24')).toBeTruthy()
    expect(validateRuleValue('IP-CIDR6', '2001:db8::1/128')).toBeUndefined()
    expect(validateRuleValue('DST-PORT', '443')).toBeUndefined()
    expect(validateRuleValue('DST-PORT', '70000')).toBeTruthy()
    expect(validateRuleValue('NETWORK', 'TCP')).toBeUndefined()
    expect(validateRuleValue('NETWORK', 'ICMP')).toBeTruthy()
  })

  it('normalizes domain and network values', () => {
    expect(normalizeRuleValue('DOMAIN-SUFFIX', ' .example.com. ')).toBe(
      'example.com',
    )
    expect(normalizeRuleValue('NETWORK', 'udp')).toBe('UDP')
    expect(normalizeRuleValue('IP-CIDR', ' 1.2.3.4/32 ')).toBe('1.2.3.4/32')
  })
})
