import type { ConfigPatchV1 } from '@metacubexd/config-editor'
import type { H3Event } from 'h3'
import type { HostedConfigService } from './hosted-config'
import type { RuleProviderInput } from './types'
import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'
import {
  assertConfigPatch,
  ConfigPatchValidationError,
} from '@metacubexd/config-editor'
import {
  createApp,
  createError,
  createRouter,
  defineEventHandler,
  getHeader,
  getQuery,
  getRouterParam,
  readBody,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import {
  HOSTED_PROFILE_ID,
  HostedConfigError,
  HostedConflictError,
} from './hosted-config'

const CONTROL_PREFIX = '/api/control'
const AGENT_VERSION = '1.280.2-hosted'

export const HOSTED_CONTROL_FEATURES = [
  'visual-config-editor',
  'config-mutations',
] as const

export interface HostedControlAppOptions {
  service: HostedConfigService
  token?: string
  publicBaseUrl?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readObjectBody(
  event: H3Event,
): Promise<Record<string, unknown>> {
  const body = await readBody(event).catch(() => null)
  if (!isRecord(body)) {
    throw new HostedConfigError('request body must be a JSON object')
  }
  return body
}

function requireString(
  body: Record<string, unknown>,
  field: string,
  options: { allowEmpty?: boolean } = {},
): string {
  const value = body[field]
  if (typeof value !== 'string') {
    throw new HostedConfigError(`${field} must be a string`)
  }
  if (!options.allowEmpty && !value.trim()) {
    throw new HostedConfigError(`${field} is required`)
  }
  return value
}

function optionalString(
  body: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = body[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new HostedConfigError(`${field} must be a string`)
  }
  return value
}

function optionalNumber(
  body: Record<string, unknown>,
  field: string,
): number | undefined {
  const value = body[field]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HostedConfigError(`${field} must be a finite number`)
  }
  return value
}

function safeTokenEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  if (bufferA.length !== bufferB.length) return false
  return timingSafeEqual(bufferA, bufferB)
}

function isTokenValid(
  authorization: string | undefined,
  queryToken: unknown,
  expected: string,
): boolean {
  if (!expected) return true
  const headerToken = authorization?.replace(/^Bearer\s+/i, '').trim()
  const candidates = [
    headerToken,
    ...(Array.isArray(queryToken) ? queryToken : [queryToken]),
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) {
      if (safeTokenEqual(candidate, expected)) return true
    }
  }
  return false
}

function requestPublicBaseUrl(event: H3Event, configured?: string): string {
  if (configured) return configured.replace(/\/+$/, '')
  const host = getHeader(event, 'x-forwarded-host') || getHeader(event, 'host')
  const protocol =
    getHeader(event, 'x-forwarded-proto') ||
    (event.node.req.socket && 'encrypted' in event.node.req.socket
      ? 'https'
      : 'http')
  if (host) return `${protocol}://${host}`
  return ''
}

function mapError(error: unknown): never {
  if (error instanceof HostedConflictError) {
    throw createError({
      statusCode: 409,
      statusMessage: error.message,
      data: {
        error: error.message,
        ...(error.data ?? {}),
        ...(error.conflicts.length ? { conflicts: error.conflicts } : {}),
      },
    })
  }
  if (error instanceof HostedConfigError) {
    throw createError({
      statusCode: error.statusCode,
      statusMessage: error.message,
      data: { error: error.message, ...(error.data ?? {}) },
    })
  }
  if (error instanceof ConfigPatchValidationError) {
    throw createError({
      statusCode: 400,
      statusMessage: 'invalid configuration patch',
      data: { error: 'invalid configuration patch' },
    })
  }
  throw error
}

async function withHostedErrors<T>(action: () => Promise<T> | T): Promise<T> {
  try {
    return await action()
  } catch (error) {
    mapError(error)
  }
}

function isPublicPath(path: string): boolean {
  return (
    path === `${CONTROL_PREFIX}/health` ||
    path === `${CONTROL_PREFIX}/info` ||
    path === `${CONTROL_PREFIX}/hosted/subscriptions/convert`
  )
}

function parseRuleProviderInput(value: unknown): RuleProviderInput {
  if (!isRecord(value)) {
    throw new HostedConfigError('provider must be an object')
  }
  const type = value.type
  if (type !== 'http' && type !== 'file' && type !== 'inline') {
    throw new HostedConfigError('provider.type must be http, file or inline')
  }
  const behavior = value.behavior
  if (
    behavior !== 'classical' &&
    behavior !== 'domain' &&
    behavior !== 'ipcidr'
  ) {
    throw new HostedConfigError(
      'provider.behavior must be classical, domain or ipcidr',
    )
  }
  const provider: RuleProviderInput = { type, behavior }
  if (typeof value.format === 'string' && value.format.trim()) {
    provider.format = value.format.trim()
  }
  if (typeof value.url === 'string' && value.url.trim()) {
    provider.url = value.url.trim()
  }
  if (typeof value.path === 'string' && value.path.trim()) {
    provider.path = value.path.trim()
  }
  if (typeof value.interval === 'number' && Number.isFinite(value.interval)) {
    provider.interval = value.interval
  }
  if (typeof value.proxy === 'string' && value.proxy.trim()) {
    provider.proxy = value.proxy.trim()
  }
  if (Array.isArray(value.payload)) {
    if (!value.payload.every((item) => typeof item === 'string')) {
      throw new HostedConfigError('provider.payload must contain strings')
    }
    provider.payload = value.payload as string[]
  }
  if (type === 'http' && !provider.url) {
    throw new HostedConfigError('provider.url is required for http providers')
  }
  if (type === 'file' && !provider.path) {
    throw new HostedConfigError('provider.path is required for file providers')
  }
  if (type === 'inline') {
    if (!provider.payload || provider.payload.length === 0) {
      throw new HostedConfigError(
        'provider.payload must contain at least one rule',
      )
    }
  }
  return provider
}

export function createHostedControlApp(options: HostedControlAppOptions) {
  const { service, token, publicBaseUrl } = options
  const app = createApp()
  const router = createRouter()

  app.use(
    defineEventHandler(async (event) => {
      const path = (event.path ?? '').split('?')[0] ?? ''
      if (!path.startsWith(CONTROL_PREFIX)) return
      const origin = getHeader(event, 'origin')
      if (origin) {
        setResponseHeader(event, 'access-control-allow-origin', origin)
        setResponseHeader(event, 'vary', 'Origin')
      }
      setResponseHeader(
        event,
        'access-control-allow-methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      )
      setResponseHeader(
        event,
        'access-control-allow-headers',
        'authorization, content-type',
      )
      if (
        getHeader(event, 'access-control-request-private-network') === 'true'
      ) {
        setResponseHeader(event, 'access-control-allow-private-network', 'true')
      }
      if (event.method === 'OPTIONS') {
        setResponseStatus(event, 204)
        return ''
      }
      if (isPublicPath(path)) return
      if (
        !isTokenValid(
          getHeader(event, 'authorization'),
          getQuery(event).token,
          token ?? '',
        )
      ) {
        setResponseStatus(event, 401)
        return { error: 'unauthorized' }
      }
    }),
  )

  router.get(
    `${CONTROL_PREFIX}/health`,
    defineEventHandler(() => ({ ok: true })),
  )

  router.get(
    `${CONTROL_PREFIX}/info`,
    defineEventHandler(async () =>
      withHostedErrors(async () => {
        let version: string | undefined
        try {
          version = await service.kernelVersion()
        } catch {
          version = undefined
        }
        return {
          hasAgent: false,
          version: AGENT_VERSION,
          platform: { os: process.platform, arch: process.arch },
          kernel: {
            bundled: false,
            path: service.configPath,
            ...(version ? { version } : {}),
          },
          features: [...HOSTED_CONTROL_FEATURES],
        }
      }),
    ),
  )

  // ---- Profile-editor compatibility surface used by the existing UI ----

  router.get(
    `${CONTROL_PREFIX}/profiles`,
    defineEventHandler(async () =>
      withHostedErrors(async () => {
        const snapshot = await service.openSnapshot()
        return [snapshot.profile]
      }),
    ),
  )

  router.get(
    `${CONTROL_PREFIX}/profiles/:id/editor`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const id = getRouterParam(event, 'id')
        if (id !== HOSTED_PROFILE_ID) {
          throw new HostedConfigError(`profile "${id}" was not found`, 404)
        }
        return service.openSnapshot()
      }),
    ),
  )

  router.post(
    `${CONTROL_PREFIX}/profiles/:id/editor/preview`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const id = getRouterParam(event, 'id')
        if (id !== HOSTED_PROFILE_ID) {
          throw new HostedConfigError(`profile "${id}" was not found`, 404)
        }
        const body = await readObjectBody(event)
        assertConfigPatch(body.patch)
        return service.previewPatch(body.patch as ConfigPatchV1)
      }),
    ),
  )

  router.put(
    `${CONTROL_PREFIX}/profiles/:id/editor`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const id = getRouterParam(event, 'id')
        if (id !== HOSTED_PROFILE_ID) {
          throw new HostedConfigError(`profile "${id}" was not found`, 404)
        }
        const body = await readObjectBody(event)
        assertConfigPatch(body.patch)
        return service.applyPatch(body.patch as ConfigPatchV1)
      }),
    ),
  )

  router.delete(
    `${CONTROL_PREFIX}/profiles/:id/editor/overlay`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const id = getRouterParam(event, 'id')
        if (id !== HOSTED_PROFILE_ID) {
          throw new HostedConfigError(`profile "${id}" was not found`, 404)
        }
        return { ok: true }
      }),
    ),
  )

  // ---- Hosted config mutation APIs ----

  router.get(
    `${CONTROL_PREFIX}/hosted/routing`,
    defineEventHandler(async () =>
      withHostedErrors(() => service.getRouting()),
    ),
  )

  router.get(
    `${CONTROL_PREFIX}/hosted/mihomo-webui`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const serviceUrl =
          requestPublicBaseUrl(event, publicBaseUrl) ||
          `http://127.0.0.1:${process.env.PORT || process.env.NITRO_PORT || 8099}`
        return service.getMihomoWebUiStatus({
          serviceUrl,
          token: token ?? '',
        })
      }),
    ),
  )

  router.post(
    `${CONTROL_PREFIX}/hosted/mihomo-webui`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        const externalUi = optionalString(body, 'externalUi') || 'ui-fork'
        const serviceUrl =
          requestPublicBaseUrl(event, publicBaseUrl) ||
          `http://127.0.0.1:${process.env.PORT || process.env.NITRO_PORT || 8099}`
        return service.configureMihomoWebUi({
          externalUi,
          serviceUrl,
          token: token ?? '',
        })
      }),
    ),
  )

  router.post(
    `${CONTROL_PREFIX}/hosted/proxy-providers/preview`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        const kind = body.kind
        if (kind !== 'protocol' && kind !== 'subscription') {
          throw new HostedConfigError('kind must be protocol or subscription')
        }
        const input = requireString(body, 'input')
        return service.previewProxyProvider({ kind, input })
      }),
    ),
  )

  router.post(
    `${CONTROL_PREFIX}/hosted/proxy-providers`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        const kind = body.kind
        if (kind !== 'protocol' && kind !== 'subscription') {
          throw new HostedConfigError('kind must be protocol or subscription')
        }
        const input = requireString(body, 'input')
        const name = requireString(body, 'name')
        const proxy = optionalString(body, 'proxy')
        const interval = optionalNumber(body, 'interval')
        const prefix = optionalString(body, 'prefix')
        return service.addProxyProvider(
          { kind, input, name, proxy, interval, prefix },
          { publicBaseUrl: requestPublicBaseUrl(event, publicBaseUrl) },
        )
      }),
    ),
  )

  router.delete(
    `${CONTROL_PREFIX}/hosted/proxy-providers/:name`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const name = getRouterParam(event, 'name') ?? ''
        const removeReferencesValue = getQuery(event).removeReferences
        const removeGroupReferences =
          removeReferencesValue === '1' || removeReferencesValue === 'true'
        return service.deleteProxyProvider(name, { removeGroupReferences })
      }),
    ),
  )

  router.get(
    `${CONTROL_PREFIX}/hosted/subscriptions/convert`,
    defineEventHandler(async (event) => {
      try {
        const url = getQuery(event).url
        if (typeof url !== 'string' || !url.trim()) {
          throw new HostedConfigError('url query parameter is required')
        }
        const yaml = await service.convertSubscription(url)
        setResponseHeader(event, 'content-type', 'text/yaml; charset=utf-8')
        setResponseHeader(event, 'cache-control', 'no-store')
        return yaml
      } catch (error) {
        mapError(error)
      }
    }),
  )

  router.post(
    `${CONTROL_PREFIX}/hosted/rules`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        const rule = requireString(body, 'rule')
        const position = body.position
        if (
          position !== undefined &&
          position !== 'top' &&
          position !== 'before-match' &&
          position !== 'bottom'
        ) {
          throw new HostedConfigError(
            'position must be top, before-match or bottom',
          )
        }
        return service.addRule({ rule, position })
      }),
    ),
  )

  router.put(
    `${CONTROL_PREFIX}/hosted/rules/order`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        if (
          !Array.isArray(body.rules) ||
          !body.rules.every((item) => typeof item === 'string')
        ) {
          throw new HostedConfigError('rules must be an array of strings')
        }
        return service.setRuleOrder(body.rules as string[])
      }),
    ),
  )

  router.post(
    `${CONTROL_PREFIX}/hosted/rule-providers`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const body = await readObjectBody(event)
        const name = requireString(body, 'name')
        const provider = parseRuleProviderInput(body.provider)
        const rulePolicy = optionalString(body, 'rulePolicy')
        const position = body.position
        if (
          position !== undefined &&
          position !== 'top' &&
          position !== 'before-match' &&
          position !== 'bottom'
        ) {
          throw new HostedConfigError(
            'position must be top, before-match or bottom',
          )
        }
        return service.addRuleProvider({ name, provider, rulePolicy, position })
      }),
    ),
  )

  router.patch(
    `${CONTROL_PREFIX}/hosted/rule-providers/:name`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const name = getRouterParam(event, 'name') ?? ''
        const body = await readObjectBody(event)
        if (
          !Array.isArray(body.payload) ||
          !body.payload.every((item) => typeof item === 'string')
        ) {
          throw new HostedConfigError('payload must be an array of strings')
        }
        return service.updateRuleProviderPayload(name, body.payload as string[])
      }),
    ),
  )

  router.delete(
    `${CONTROL_PREFIX}/hosted/rule-providers/:name`,
    defineEventHandler(async (event) =>
      withHostedErrors(async () => {
        const name = getRouterParam(event, 'name') ?? ''
        const removeRulesValue = getQuery(event).removeRules
        const removeReferencingRules =
          removeRulesValue === '1' || removeRulesValue === 'true'
        return service.deleteRuleProvider(name, { removeReferencingRules })
      }),
    ),
  )

  app.use(router)
  return app
}
