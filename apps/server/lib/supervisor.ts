import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAgent } from '@metacubexd/agent'

/** Parsed server runtime config, sourced entirely from env. */
export interface ServerEnv {
  controlPort: number
  clashApiPort: number
  mixedPort: number
  dataDir: string
  mihomoBin: string
  controlToken: string
  clashSecret: string
  githubToken: string
  defaultBackendURL: string
  /**
   * Hosted companion mode: when set, the server serves the dashboard and the
   * config-mutation API for an existing mihomo config file instead of spawning
   * a Bundled Kernel.
   */
  hostedConfigPath: string
  hostedHomeDir: string
  hostedApiUrl: string
  hostedPublicBaseUrl: string
  hostedBackupDir: string
}

function int(value: string | undefined, fallback: number): number {
  const n = value == null ? Number.NaN : Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

let generatedHostedToken = ''

export function hostedDataDir(): string {
  return (
    process.env.COMPANION_DATA_DIR?.trim() ||
    join(homedir(), '.config', 'metacubexd')
  )
}

export function hostedTokenFile(): string {
  return join(hostedDataDir(), 'token.json')
}

function readStoredToken(file: string): string | undefined {
  if (!existsSync(file)) return undefined
  try {
    const raw = readFileSync(file, 'utf8').trim()
    if (!raw) return undefined
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as { token?: unknown }
      return typeof parsed.token === 'string' && parsed.token.trim()
        ? parsed.token.trim()
        : undefined
    }
    // Backward compatibility with the old plain-text token file.
    return raw
  } catch {
    return undefined
  }
}

function hostedToken(): string {
  if (generatedHostedToken) return generatedHostedToken
  // Persist the auto-generated token so separate Nitro chunks/restarts agree
  // on the same value (config.js injects it; middleware and the hosted router
  // validate it). The file is private to the current user.
  const dataDir = hostedDataDir()
  const tokenFile = hostedTokenFile()
  try {
    const existing =
      readStoredToken(tokenFile) ?? readStoredToken(join(dataDir, 'token'))
    if (existing) {
      generatedHostedToken = existing
      return generatedHostedToken
    }
    mkdirSync(dataDir, { recursive: true })
    const token = randomBytes(24).toString('hex')
    writeFileSync(
      tokenFile,
      `${JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2)}\n`,
      { mode: 0o600 },
    )
    chmodSync(tokenFile, 0o600)
    generatedHostedToken = token
    return token
  } catch {
    generatedHostedToken = randomBytes(24).toString('hex')
    return generatedHostedToken
  }
}

/** Read process.env into a typed ServerEnv with documented defaults. */
export function serverEnv(): ServerEnv {
  const hostedConfigPath = process.env.MIHOMO_CONFIG?.trim() ?? ''
  const explicitToken = process.env.CONTROL_TOKEN ?? ''
  return {
    controlPort: int(process.env.CONTROL_PORT, 8080),
    clashApiPort: int(process.env.CLASH_API_PORT, 9090),
    mixedPort: int(process.env.MIXED_PORT, 7890),
    dataDir: process.env.DATA_DIR ?? '/data',
    mihomoBin: process.env.MIHOMO_BIN ?? '/usr/local/bin/mihomo',
    controlToken: explicitToken || (hostedConfigPath ? hostedToken() : ''),
    clashSecret: process.env.CLASH_SECRET ?? '',
    githubToken: process.env.GITHUB_TOKEN ?? '',
    defaultBackendURL: process.env.DEFAULT_BACKEND_URL ?? '',
    hostedConfigPath,
    hostedHomeDir: process.env.MIHOMO_HOME?.trim() ?? '',
    hostedApiUrl: process.env.MIHOMO_API_URL?.trim() ?? '',
    hostedPublicBaseUrl: process.env.COMPANION_PUBLIC_URL?.trim() ?? '',
    hostedBackupDir: process.env.COMPANION_BACKUP_DIR?.trim() ?? '',
  }
}

export type Agent = ReturnType<typeof createAgent>

let agentSingleton: Agent | undefined

/**
 * Module-singleton agent. Built once per process from serverEnv():
 * homeDir/profilesDir/activeConfigPath live under DATA_DIR; the kernel binary
 * is MIHOMO_BIN; agentToken comes from CONTROL_TOKEN (empty => unauthenticated,
 * which the auth middleware treats as "no token configured").
 */
export function getAgent(): Agent {
  if (agentSingleton) return agentSingleton
  const env = serverEnv()
  agentSingleton = createAgent({
    binaryPath: env.mihomoBin,
    homeDir: env.dataDir,
    profilesDir: join(env.dataDir, 'profiles'),
    activeConfigPath: join(env.dataDir, 'active.yaml'),
    agentToken: env.controlToken || undefined,
    scheduledBackup: true,
    // The agent's supervisor injects these into the active config before
    // spawning mihomo (per Plan 02). external-controller must bind 0.0.0.0 so
    // the published container port is reachable; secret is CLASH_SECRET.
    externalController: `0.0.0.0:${env.clashApiPort}`,
    secret: env.clashSecret,
    // Inject mixed-port too, otherwise MIXED_PORT is dead env: the supervisor
    // strips any profile mixed-port on spawn and, without a managed value, never
    // re-adds one, so the published proxy port (7890) stays closed (#2067).
    mixedPort: env.mixedPort,
  })
  return agentSingleton
}

/** Test-only reset hook. */
export function __resetAgentForTests(): void {
  agentSingleton = undefined
}
