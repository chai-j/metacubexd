#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return undefined
  return process.argv[index + 1]
}

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const serverEntry = resolve(repoRoot, 'apps/server/.output/server/index.mjs')

if (!existsSync(serverEntry)) {
  console.error(
    'Server build not found. Run:\n  pnpm build:ui && pnpm --filter @metacubexd/server build\nor:\n  pnpm build:hosted',
  )
  process.exit(1)
}

const configCandidates = [
  arg('config'),
  process.env.MIHOMO_CONFIG,
  '/opt/homebrew/etc/mihomo/config.yaml',
  resolve(homedir(), '.config/mihomo/config.yaml'),
].filter(Boolean)

const configPath = configCandidates.find((candidate) => existsSync(candidate))
if (!configPath) {
  console.error(
    'No mihomo config found. Pass --config /path/to/config.yaml or set MIHOMO_CONFIG.',
  )
  process.exit(1)
}

const port = arg('port') || process.env.PORT || '8099'
const host = arg('host') || process.env.HOST || '127.0.0.1'
const env = {
  ...process.env,
  MIHOMO_CONFIG: resolve(configPath),
  PORT: port,
  NITRO_PORT: port,
  HOST: host,
  NITRO_HOST: host,
}

console.log(`[hosted] config: ${resolve(configPath)}`)
console.log(
  `[hosted] dashboard: http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`,
)

const child = spawn(process.execPath, [serverEntry], {
  env,
  stdio: 'inherit',
})
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
