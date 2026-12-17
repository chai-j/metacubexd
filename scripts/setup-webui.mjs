#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return undefined
  return process.argv[index + 1]
}

const scriptDir = dirname(fileURLToPath(import.meta.url))

function findMihomoConfig() {
  const candidates = [
    arg('mihomo-config'),
    process.env.MIHOMO_CONFIG,
    '/opt/homebrew/etc/mihomo/config.yaml',
    '/usr/local/etc/mihomo/config.yaml',
    resolve(homedir(), '.config/mihomo/config.yaml'),
  ].filter(Boolean)
  return candidates.find((candidate) => existsSync(candidate))
}

function readBackendUrl(configPath) {
  if (!configPath) return 'http://127.0.0.1:9090'
  try {
    const text = readFileSync(configPath, 'utf8')
    const match = text.match(/^external-controller:\s*['"]?([^\s'"]+)/m)
    if (!match) return 'http://127.0.0.1:9090'
    let value = match[1]
    if (!/^https?:\/\//i.test(value)) value = `http://${value}`
    const url = new URL(value)
    if (url.hostname === '0.0.0.0' || url.hostname === '::') {
      url.hostname = '127.0.0.1'
    }
    return url.origin
  } catch {
    return 'http://127.0.0.1:9090'
  }
}

function findUiDist() {
  const candidates = [
    process.env.MCXD_UI_DIR,
    resolve(scriptDir, '../packages/ui/.output/public'),
    resolve(scriptDir, '../public'),
  ].filter(Boolean)
  return candidates.find((candidate) =>
    existsSync(join(candidate, 'index.html')),
  )
}

function getToken() {
  const explicit = arg('token') || process.env.CONTROL_TOKEN
  if (explicit) return explicit
  const dataDir =
    process.env.COMPANION_DATA_DIR?.trim() ||
    join(homedir(), '.config', 'metacubexd')
  const tokenFile = join(dataDir, 'token.json')
  for (const file of [tokenFile, join(dataDir, 'token')]) {
    if (!existsSync(file)) continue
    const raw = readFileSync(file, 'utf8').trim()
    if (!raw) continue
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw)
        if (typeof parsed.token === 'string' && parsed.token.trim()) {
          return parsed.token.trim()
        }
      } catch {
        // ignore malformed JSON and try next file
      }
    } else {
      return raw
    }
  }
  mkdirSync(dataDir, { recursive: true })
  const token = randomBytes(24).toString('hex')
  writeFileSync(
    tokenFile,
    `${JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2)}\n`,
    { mode: 0o600 },
  )
  chmodSync(tokenFile, 0o600)
  return token
}

const configPath = findMihomoConfig()
const mihomoHome = configPath ? dirname(configPath) : undefined
const targetDir = resolve(
  arg('dir') ||
    (mihomoHome
      ? join(mihomoHome, 'ui-fork')
      : join(homedir(), '.config/mihomo/ui-fork')),
)
const controlUrl = (
  arg('control-url') || 'http://127.0.0.1:8099/api/control'
).replace(/\/+$/, '')
const backendUrl = (arg('backend-url') || readBackendUrl(configPath)).replace(
  /\/+$/,
  '',
)

const uiDist = findUiDist()
if (!uiDist) {
  console.error(
    'Built UI not found. Run `pnpm build:ui` first (or install metacubexd from Homebrew).',
  )
  process.exit(1)
}

const token = getToken()
mkdirSync(targetDir, { recursive: true })
cpSync(uiDist, targetDir, { recursive: true, force: true })
const runtimeConfig = {
  defaultBackendURL: backendUrl,
  controlBase: controlUrl,
  controlToken: token,
}
writeFileSync(
  join(targetDir, 'config.js'),
  `window.__METACUBEXD_CONFIG__ = ${JSON.stringify(runtimeConfig)}\n`,
  'utf8',
)

const insideHome =
  mihomoHome &&
  (targetDir === mihomoHome || targetDir.startsWith(`${mihomoHome}/`))
const externalUiValue = insideHome
  ? targetDir.slice(mihomoHome.length + 1)
  : targetDir

console.log(`WebUI 已部署到: ${targetDir}`)
console.log(`伴侣 API:      ${controlUrl}`)
console.log(`mihomo API:    ${backendUrl}`)
console.log('')
console.log('请在 mihomo config.yaml 中设置：')
console.log(`  external-ui: ${externalUiValue}`)
console.log('  # 注释掉 external-ui-url，避免 mihomo 自动更新回官方 UI')
console.log('')
console.log(
  `重启 mihomo 后打开: ${backendUrl}/ui/ （保持 companion 服务运行即可使用写配置功能）`,
)
if (!insideHome && !process.env.SAFE_PATHS) {
  console.log(
    '提示: external-ui 在 mihomo 工作目录之外时，需要为 mihomo 设置 SAFE_PATHS 环境变量。',
  )
}
