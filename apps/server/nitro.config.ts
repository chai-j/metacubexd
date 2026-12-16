import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineNitroConfig } from 'nitropack/config'

// UI_DIST overrides the bundled static dashboard at runtime (set in Docker).
// Dev fallback resolves the sibling packages/ui generate output.
const rawUiDist =
  process.env.UI_DIST ||
  fileURLToPath(new URL('../../packages/ui/.output/public', import.meta.url))

/**
 * Nitro serves files from publicAssets before route handlers. The static
 * dashboard ships a build-time config.js, which would shadow the dynamic
 * `/config.js` route that injects the runtime control token/backend URL.
 * Copy the UI output without that one file so the route can handle it, while
 * static deployments (which consume packages/ui/.output/public directly) keep
 * their original config.js.
 */
function prepareUiDist(source: string): string {
  if (!existsSync(join(source, 'config.js'))) return source
  const target = fileURLToPath(
    new URL('./node_modules/.cache/mcxd-ui-public', import.meta.url),
  )
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  for (const entry of readdirSync(source)) {
    if (entry === 'config.js') continue
    cpSync(join(source, entry), join(target, entry), { recursive: true })
  }
  return target
}

const uiDist = prepareUiDist(rawUiDist)

export default defineNitroConfig({
  preset: 'node-server',
  // Pin so Nitro feature flags do not drift between builds.
  compatibilityDate: '2025-01-01',
  // Serve the prebuilt dashboard. maxAge: 1 year (hashed assets are immutable).
  publicAssets: [{ baseURL: '/', dir: uiDist, maxAge: 60 * 60 * 24 * 365 }],
  // Exclude test files from Nitro's middleware/routes scanner.
  ignore: ['**/__tests__/**', '**/*.spec.ts', '**/*.test.ts'],
  // NOTE: Intentionally NO Clash-API proxy here. Nitro routeRules `proxy`
  // cannot upgrade WebSocket connections (nitrojs/nitro#2886), and the
  // dashboard talks to mihomo's Clash API over native WebSocket (traffic,
  // connections, logs). Proxying would yield a half-broken endpoint (HTTP ok,
  // WS dead). Instead the agent injects `external-controller: 0.0.0.0:<port>`
  // into the active config and the published 9090 port is hit directly by the
  // UI endpoint store. Do NOT add a /clash-api proxy route.
})
