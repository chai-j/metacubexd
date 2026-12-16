import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { parseShareLink, parseShareLinks, ShareLinkError } from './share-links'
import { parseSubscriptionContent, SubscriptionError } from './subscriptions'

function b64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64')
}

describe('share link parser', () => {
  it('parses SIP002 ss links including plugins', () => {
    const userinfo = b64('aes-256-gcm:p@ss')
    const proxy = parseShareLink(
      `ss://${userinfo}@example.com:8388?plugin=${encodeURIComponent('obfs-local;obfs=http;obfs-host=bing.com')}#ss-node`,
    )
    expect(proxy).toMatchObject({
      name: 'ss-node',
      type: 'ss',
      server: 'example.com',
      port: 8388,
      cipher: 'aes-256-gcm',
      password: 'p@ss',
      plugin: 'obfs',
      'plugin-opts': { mode: 'http', host: 'bing.com' },
    })
  })

  it('parses legacy base64 ss links and IPv6 hosts', () => {
    const payload = b64('chacha20-ietf-poly1305:password@[2001:db8::1]:443')
    const proxy = parseShareLink(`ss://${payload}#v6`)
    expect(proxy.server).toBe('2001:db8::1')
    expect(proxy.port).toBe(443)
    expect(proxy.password).toBe('password')
  })

  it('parses vmess JSON links into ws/tls proxy objects', () => {
    const payload = {
      v: '2',
      ps: 'vmess-node',
      add: 'example.com',
      port: '443',
      id: '11111111-1111-1111-1111-111111111111',
      aid: '0',
      scy: 'auto',
      net: 'ws',
      type: 'none',
      host: 'cdn.example.com',
      path: '/ws',
      tls: 'tls',
      sni: 'example.com',
    }
    const proxy = parseShareLink(`vmess://${b64(JSON.stringify(payload))}`)
    expect(proxy).toMatchObject({
      name: 'vmess-node',
      type: 'vmess',
      server: 'example.com',
      port: 443,
      uuid: payload.id,
      tls: true,
      servername: 'example.com',
      network: 'ws',
      'ws-opts': {
        path: '/ws',
        headers: { Host: 'cdn.example.com' },
      },
    })
  })

  it('parses vless reality links', () => {
    const proxy = parseShareLink(
      'vless://11111111-1111-1111-1111-111111111111@example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.example.com&fp=chrome&pbk=PUBKEY&sid=abcd&type=tcp#vless-node',
    )
    expect(proxy).toMatchObject({
      name: 'vless-node',
      type: 'vless',
      server: 'example.com',
      port: 443,
      flow: 'xtls-rprx-vision',
      tls: true,
      servername: 'www.example.com',
      'client-fingerprint': 'chrome',
      'reality-opts': {
        'public-key': 'PUBKEY',
        'short-id': 'abcd',
      },
    })
  })

  it('parses trojan links with ws transport and password percent-decoding', () => {
    const proxy = parseShareLink(
      'trojan://p%40ss@example.com:443?sni=example.com&type=ws&host=cdn.example.com&path=%2Fws&allowInsecure=1#trojan-node',
    )
    expect(proxy).toMatchObject({
      name: 'trojan-node',
      type: 'trojan',
      server: 'example.com',
      port: 443,
      password: 'p@ss',
      sni: 'example.com',
      'skip-cert-verify': true,
      network: 'ws',
      'ws-opts': {
        path: '/ws',
        headers: { Host: 'cdn.example.com' },
      },
    })
  })

  it('parses hysteria2 and hy2 links', () => {
    const proxy = parseShareLink(
      'hy2://authpass@example.com:8443?sni=example.com&insecure=1&obfs=salamander&obfs-password=obfspass#hy2-node',
    )
    expect(proxy).toMatchObject({
      name: 'hy2-node',
      type: 'hysteria2',
      server: 'example.com',
      port: 8443,
      password: 'authpass',
      sni: 'example.com',
      'skip-cert-verify': true,
      obfs: 'salamander',
      'obfs-password': 'obfspass',
    })
  })

  it('parses tuic, anytls and socks5 links', () => {
    expect(
      parseShareLink(
        'tuic://uuid-1:tuicpass@example.com:443?congestion_control=bbr&udp_relay_mode=native&alpn=h3&sni=example.com#tuic-node',
      ),
    ).toMatchObject({
      name: 'tuic-node',
      type: 'tuic',
      uuid: 'uuid-1',
      password: 'tuicpass',
      'congestion-controller': 'bbr',
      'udp-relay-mode': 'native',
      alpn: ['h3'],
    })
    expect(
      parseShareLink(
        'anytls://anypass@example.com:443?sni=example.com&insecure=1#anytls-node',
      ),
    ).toMatchObject({
      type: 'anytls',
      password: 'anypass',
      sni: 'example.com',
      'skip-cert-verify': true,
    })
    expect(
      parseShareLink('socks5://user:sockpass@example.com:1080#socks-node'),
    ).toMatchObject({
      type: 'socks5',
      username: 'user',
      password: 'sockpass',
      udp: true,
    })
  })

  it('collects per-line errors without dropping valid links', () => {
    const parsed = parseShareLinks(
      [
        'trojan://pass@example.com:443#good',
        'not-a-link',
        'vmess://not-base64',
      ].join('\n'),
    )
    expect(parsed.proxies).toHaveLength(1)
    expect(parsed.errors).toHaveLength(2)
  })

  it('rejects unsupported schemes', () => {
    expect(() => parseShareLink('ftp://example.com')).toThrow(ShareLinkError)
  })
})

describe('subscription content parser', () => {
  const trojan = 'trojan://pass@example.com:443?sni=example.com#trojan-node'

  it('parses Clash proxies YAML', () => {
    const parsed = parseSubscriptionContent(
      'proxies:\n  - name: yaml-node\n    type: trojan\n    server: example.org\n    port: 443\n    password: pass\n',
    )
    expect(parsed.format).toBe('clash')
    expect(parsed.proxies).toHaveLength(1)
    expect(parsed.proxies[0]).toMatchObject({
      name: 'yaml-node',
      type: 'trojan',
      server: 'example.org',
      port: 443,
    })
  })

  it('parses base64-encoded URI lists', () => {
    const parsed = parseSubscriptionContent(b64(`${trojan}\n${trojan}\n`))
    expect(parsed.format).toBe('base64')
    expect(parsed.proxies).toHaveLength(2)
  })

  it('parses plain URI lists with partial errors', () => {
    const parsed = parseSubscriptionContent(`${trojan}\ninvalid-line\n`)
    expect(parsed.format).toBe('uri-list')
    expect(parsed.proxies).toHaveLength(1)
    expect(parsed.errors).toHaveLength(1)
  })

  it('rejects unsupported/empty bodies', () => {
    expect(() => parseSubscriptionContent('')).toThrow(SubscriptionError)
    expect(() => parseSubscriptionContent('just some text')).toThrow(
      SubscriptionError,
    )
  })
})
