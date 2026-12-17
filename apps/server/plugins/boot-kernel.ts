import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineNitroPlugin } from 'nitropack/runtime'
import { getHostedRuntime } from '../lib/hosted'
import { getAgent, serverEnv } from '../lib/supervisor'

// All-in-One Server: Nitro is otherwise lazy — the agent only acts on
// /api/control requests — so without this the Bundled Kernel never spawns and
// CLASH_API_PORT / MIXED_PORT stay closed (#2067).
//
// Start it on boot, fire-and-forget so a slow or failing kernel can't wedge
// server startup; the supervisor's crash watchdog and the dashboard's Start
// action cover recovery.
export default defineNitroPlugin((nitroApp) => {
  if (serverEnv().hostedConfigPath) {
    // The companion can write the config file and serves an auto-generated
    // control token through /config.js, so default to loopback when the
    // operator did not explicitly choose a bind address.
    if (!process.env.HOST && !process.env.NITRO_HOST) {
      process.env.HOST = '127.0.0.1'
      process.env.NITRO_HOST = '127.0.0.1'
    }
    console.log(
      `[hosted] managing existing mihomo config ${serverEnv().hostedConfigPath}; bundled kernel disabled`,
    )
    const runtime = getHostedRuntime()
    const host = process.env.HOST || process.env.NITRO_HOST || '127.0.0.1'
    const port = process.env.PORT || process.env.NITRO_PORT || String(3000)
    console.log(`[hosted] dashboard: http://${host}:${port}`)
    console.log(`[hosted] mihomo API: ${runtime.defaultBackendURL}`)
    console.log(
      `[hosted] webui via mihomo: ${runtime.defaultBackendURL}/ui/ (after external-ui setup)`,
    )
    const tokenFile = join(
      process.env.COMPANION_DATA_DIR?.trim() ||
        join(homedir(), '.config', 'metacubexd-companion'),
      'token',
    )
    console.log(
      `[hosted] token file: ${tokenFile} (run \`metacubexd-companion info\` for URL and token)`,
    )
    return
  }
  const { supervisor, scheduler, backupScheduler } = getAgent()
  console.log('[kernel] starting bundled mihomo on boot…')
  supervisor
    .start()
    .then((s) =>
      console.log(`[kernel] ${s.status}${s.pid ? ` (pid ${s.pid})` : ''}`),
    )
    .catch((err) => console.error('[kernel] failed to start on boot:', err))

  // Drive Remote Profile auto-update on each 60s tick (#2107) and optional
  // scheduled WebDAV backups.
  scheduler.start()
  backupScheduler?.start()
  console.log('[profiles] auto-update scheduler started')

  // Gracefully stop schedulers and the Bundled Kernel when Nitro shuts down.
  nitroApp.hooks.hook('close', async () => {
    scheduler.stop()
    backupScheduler?.stop()
    await supervisor.dispose()
  })
})
