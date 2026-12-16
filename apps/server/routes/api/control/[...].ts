import type { NodeListener } from 'h3'
import { defineEventHandler, fromNodeMiddleware, toNodeListener } from 'h3'
import { getHostedRuntime, isHostedMode } from '../../../lib/hosted'
import { getAgent } from '../../../lib/supervisor'

let cachedRouter: ReturnType<typeof getAgent>['router'] | undefined
let cachedListener: NodeListener | undefined
let cachedHostedApp: ReturnType<typeof getHostedRuntime>['app'] | undefined
let cachedHostedListener: NodeListener | undefined

function getControlListener(): NodeListener {
  const { router } = getAgent()
  if (router !== cachedRouter || !cachedListener) {
    cachedRouter = router
    cachedListener = toNodeListener(router)
  }
  return cachedListener
}

function getHostedListener(): NodeListener {
  const { app } = getHostedRuntime()
  if (app !== cachedHostedApp || !cachedHostedListener) {
    cachedHostedApp = app
    cachedHostedListener = toNodeListener(app)
  }
  return cachedHostedListener
}

// The agent router is an h3 app whose internal routes are absolute
// ('/api/control/...'). Forward the original request lazily so getAgent() is
// initialized on demand rather than frozen at module import time. In hosted
// companion mode a separate config-file-backed router handles the same prefix.
export default defineEventHandler(
  fromNodeMiddleware((req, res, _next) => {
    if (isHostedMode()) {
      getHostedListener()(req, res)
      return
    }
    getControlListener()(req, res)
  }),
)
