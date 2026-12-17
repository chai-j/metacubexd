import type {
  ConfigDiagnostic,
  ConfigObject,
  ConfigPatchV1,
} from '@metacubexd/config-editor'
import type { MihomoApi } from './mihomo-api'
import type {
  FetchSubscriptionOptions,
  ParsedSubscription,
} from './subscriptions'
import type {
  ProxyProviderPreviewInput,
  RuleInsertPosition,
  RuleProviderInput,
} from './types'
import { constants, existsSync } from 'node:fs'
import {
  access,
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import {
  applyPatch,
  hashConfigValue,
  openDocument,
  splitRuleFields,
} from '@metacubexd/config-editor'
import { stringify } from 'yaml'
import { dedupeProxyNames, parseShareLink, ShareLinkError } from './share-links'
import {
  fetchSubscription,
  SubscriptionError,
  summarizeProxies,
} from './subscriptions'
import {
  addProxyProvider,
  addRuleProvider,
  deleteProxyProvider,
  deleteRuleProvider,
  findProxyProviderGroupReferences,
  findRuleProviderRuleIndices,
  getMihomoWebUiSettings,
  getProxyProviderNames,
  getRuleProviderNames,
  getRuleProviders,
  getRules,
  insertRule,
  setRuleOrder,
  updateRuleProviderPayload,
  YamlEditError,
} from './yaml-edit'

export const HOSTED_PROFILE_ID = 'hosted-config'

export class HostedConfigError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
    readonly data?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'HostedConfigError'
  }
}

export class HostedConflictError extends HostedConfigError {
  constructor(
    message: string,
    readonly conflicts: unknown[] = [],
    data?: Record<string, unknown>,
  ) {
    super(message, 409, data)
    this.name = 'HostedConflictError'
  }
}

export class HostedValidationError extends HostedConfigError {
  constructor(
    message: string,
    readonly diagnostics: ConfigDiagnostic[] = [],
  ) {
    super(message, 400, { diagnostics })
    this.name = 'HostedValidationError'
  }
}

export class HostedApplyError extends HostedConfigError {
  constructor(message: string) {
    super(message, 502)
    this.name = 'HostedApplyError'
  }
}

export interface HostedProfileMeta {
  id: string
  name: string
  type: 'local'
  active: boolean
  updatedAt: number
}

export interface HostedProfileEditorSnapshot {
  profile: HostedProfileMeta
  active: boolean
  revision: string
  editableYaml: string
  composedYaml: string
  schemaVersion: string
  composition: HostedProfileMeta[]
  diagnostics: ConfigDiagnostic[]
  conflicts: unknown[]
}

export interface HostedProfileEditorPreview extends HostedProfileEditorSnapshot {
  patch: ConfigPatchV1
}

export interface HostedKernelState {
  status: 'running' | 'unknown'
  externalController: string
  secret: string
  version?: string
}

export interface HostedProfileEditorApplyResult {
  profile: HostedProfileMeta
  activeId: string
  revision: string
  kernel: HostedKernelState
}

export interface ProxyProviderPreview {
  kind: 'protocol' | 'subscription'
  format: string
  proxies: ReturnType<typeof summarizeProxies>
  errors: ParsedSubscription['errors']
  suggestedName?: string
  total: number
}

export interface AddProxyProviderInput {
  kind: 'protocol' | 'subscription'
  input: string
  name: string
  proxy?: string
  interval?: number
  prefix?: string
}

export interface AddRuleProviderInput {
  name: string
  provider: RuleProviderInput
  rulePolicy?: string
  position?: RuleInsertPosition
}

export interface HostedConfigServiceOptions {
  configPath: string
  homeDir?: string
  api: MihomoApi
  backupDir?: string
  validateCandidate?: (
    yaml: string,
  ) => Promise<{ valid: boolean; message?: string }>
  fetch?: typeof globalThis.fetch
  publicBaseUrl?: string
  subscriptionOptions?: Omit<FetchSubscriptionOptions, 'fetch'>
  maxBackups?: number
}

export interface MihomoWebUiStatus {
  serviceUrl: string
  controlBase: string
  token: string
  mihomoApiUrl: string
  externalUi?: string
  externalUiUrl?: string
  uiDirName: string
  uiDirPath: string
  configJsPath: string
  configJsExists: boolean
  writable: boolean
  uiUrl: string
  deployed: boolean
}

function diagnosticKey(diagnostic: ConfigDiagnostic): string {
  return `${diagnostic.code}|${diagnostic.path.join('.')}|${diagnostic.message}`
}

function errorDiagnostics(yaml: string): {
  document: ReturnType<typeof openDocument>
  errors: ConfigDiagnostic[]
} {
  let document: ReturnType<typeof openDocument>
  try {
    document = openDocument(yaml)
  } catch (error) {
    throw new HostedValidationError(
      error instanceof Error ? error.message : 'invalid YAML configuration',
    )
  }
  return {
    document,
    errors: document.diagnostics.filter((item) => item.severity === 'error'),
  }
}

function summarizeShareError(error: unknown): string {
  if (error instanceof ShareLinkError || error instanceof SubscriptionError) {
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
  return slug || 'custom'
}

function providerFileName(name: string): string {
  const hash = hashConfigValue(name).slice(0, 6)
  return `${slugify(name).slice(0, 40)}-${hash}.yaml`
}

function isValidRuleLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  const fields = splitRuleFields(trimmed)
  const minimumFields = fields[0]?.trim().toUpperCase() === 'MATCH' ? 2 : 3
  return (
    fields.length >= minimumFields &&
    fields.every((field) => field.trim().length > 0)
  )
}

let tempCounter = 0

export class HostedConfigService {
  readonly configPath: string
  readonly homeDir: string
  readonly backupDir: string
  private readonly api: MihomoApi
  private readonly validateCandidate?: HostedConfigServiceOptions['validateCandidate']
  private readonly fetchImpl?: typeof globalThis.fetch
  private readonly subscriptionOptions: Omit<FetchSubscriptionOptions, 'fetch'>
  private readonly fallbackPublicBaseUrl?: string
  private readonly maxBackups: number
  private queue: Promise<unknown> = Promise.resolve()

  constructor(options: HostedConfigServiceOptions) {
    this.configPath = resolve(options.configPath)
    this.homeDir = resolve(options.homeDir ?? dirname(this.configPath))
    this.api = options.api
    this.backupDir =
      options.backupDir ??
      join(homedir(), '.config', 'metacubexd-companion', 'backups')
    this.validateCandidate = options.validateCandidate
    this.fetchImpl = options.fetch
    this.subscriptionOptions = options.subscriptionOptions ?? {}
    this.fallbackPublicBaseUrl = options.publicBaseUrl
    this.maxBackups = options.maxBackups ?? 20
  }

  get mihomoApiUrl(): string {
    return this.api.baseUrl
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async readRaw(): Promise<string> {
    try {
      return await readFile(this.configPath, 'utf8')
    } catch (error) {
      throw new HostedConfigError(
        `unable to read mihomo config at ${this.configPath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        500,
      )
    }
  }

  private async profileMeta(): Promise<HostedProfileMeta> {
    let updatedAt = Date.now()
    try {
      updatedAt = (await stat(this.configPath)).mtimeMs
    } catch {
      // keep current time
    }
    return {
      id: HOSTED_PROFILE_ID,
      name: basename(this.configPath),
      type: 'local',
      active: true,
      updatedAt,
    }
  }

  private async snapshotFromYaml(
    yaml: string,
    extra: Partial<HostedProfileEditorSnapshot> = {},
  ): Promise<HostedProfileEditorSnapshot> {
    const { document } = errorDiagnostics(yaml)
    const profile = await this.profileMeta()
    return {
      profile,
      active: true,
      revision: document.revision,
      editableYaml: yaml,
      composedYaml: yaml,
      schemaVersion: 'mihomo-hosted-config',
      composition: [profile],
      diagnostics: document.diagnostics,
      conflicts: [],
      ...extra,
    }
  }

  private async kernelState(): Promise<HostedKernelState> {
    let version: string | undefined
    try {
      version = await this.api.getVersion()
    } catch {
      // The apply itself already succeeded; metadata is best-effort.
    }
    return {
      status: 'running',
      externalController: this.api.baseUrl,
      secret: '',
      ...(version ? { version } : {}),
    }
  }

  async kernelVersion(): Promise<string | undefined> {
    return this.api.getVersion()
  }

  private async backup(raw: string): Promise<void> {
    try {
      await mkdir(this.backupDir, { recursive: true })
      const stamp = new Date()
        .toISOString()
        .replaceAll(':', '-')
        .replaceAll('.', '-')
      const file = join(this.backupDir, `config-${stamp}.yaml`)
      await writeFile(file, raw, { mode: 0o600 })
      const files = (await readdir(this.backupDir))
        .filter((name) => name.startsWith('config-') && name.endsWith('.yaml'))
        .sort()
      for (const old of files.slice(
        0,
        Math.max(0, files.length - this.maxBackups),
      )) {
        await rm(join(this.backupDir, old), { force: true }).catch(() => {})
      }
    } catch {
      // Backups improve recoverability but must not block a valid edit.
    }
  }

  private async atomicWrite(content: string): Promise<void> {
    const directory = dirname(this.configPath)
    await mkdir(directory, { recursive: true })
    let mode = 0o600
    try {
      mode = (await stat(this.configPath)).mode & 0o777
    } catch {
      // New file.
    }
    const temp = join(
      directory,
      `.${basename(this.configPath)}.${process.pid}.${++tempCounter}.tmp`,
    )
    try {
      await writeFile(temp, content, { mode })
      await chmod(temp, mode)
      await rename(temp, this.configPath)
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {})
      throw error
    }
  }

  private assertNoNewDiagnostics(baselineYaml: string, nextYaml: string): void {
    const baseline = errorDiagnostics(baselineYaml)
    const next = errorDiagnostics(nextYaml)
    const baselineKeys = new Set(baseline.errors.map(diagnosticKey))
    const introduced = next.errors.filter(
      (item) => !baselineKeys.has(diagnosticKey(item)),
    )
    if (introduced.length) {
      throw new HostedValidationError(
        introduced[0]?.message ?? 'configuration validation failed',
        introduced,
      )
    }
  }

  private async validateWithMihomo(yaml: string): Promise<void> {
    if (!this.validateCandidate) return
    const result = await this.validateCandidate(yaml)
    if (!result.valid) {
      throw new HostedValidationError(
        result.message || 'mihomo rejected the candidate configuration',
      )
    }
  }

  /**
   * Serialize config mutation: validate, snapshot backup, atomically write,
   * reload the running kernel, and restore + reload the previous file if the
   * reload fails.
   */
  private async mutateConfig<T>(
    transform: (yaml: string) => { yaml: string; result: T },
  ): Promise<T & { kernel: HostedKernelState }> {
    return this.runExclusive(async () => {
      const previousYaml = await this.readRaw()
      let transformed: { yaml: string; result: T }
      try {
        transformed = transform(previousYaml)
      } catch (error) {
        if (error instanceof YamlEditError) {
          throw new HostedConfigError(error.message, 400)
        }
        throw error
      }
      const nextYaml = transformed.yaml
      this.assertNoNewDiagnostics(previousYaml, nextYaml)
      await this.validateWithMihomo(nextYaml)
      await this.backup(previousYaml)
      try {
        await this.atomicWrite(nextYaml)
      } catch (error) {
        throw new HostedConfigError(
          `unable to write config: ${error instanceof Error ? error.message : String(error)}`,
          500,
        )
      }
      try {
        await this.api.reloadConfig({
          configPath: this.configPath,
          homeDir: this.homeDir,
        })
      } catch (error) {
        await this.atomicWrite(previousYaml).catch(() => {})
        await this.api
          .reloadConfig({ configPath: this.configPath, homeDir: this.homeDir })
          .catch(() => {})
        throw new HostedApplyError(
          `mihomo reload failed; previous config restored: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
      return {
        ...transformed.result,
        kernel: await this.kernelState(),
      }
    })
  }

  // ---- Profile-editor-compatible APIs (for the existing rule editor) ----

  async openSnapshot(): Promise<HostedProfileEditorSnapshot> {
    const raw = await this.readRaw()
    return this.snapshotFromYaml(raw)
  }

  async previewPatch(
    patch: ConfigPatchV1,
  ): Promise<HostedProfileEditorPreview> {
    const raw = await this.readRaw()
    const result = applyPatch(raw, patch)
    const snapshot = await this.snapshotFromYaml(result.document.yaml, {
      revision: result.document.revision,
      editableYaml: result.document.yaml,
      composedYaml: result.document.yaml,
      diagnostics: result.document.diagnostics,
      conflicts: result.conflicts,
    })
    return { ...snapshot, patch }
  }

  async applyPatch(
    patch: ConfigPatchV1,
  ): Promise<HostedProfileEditorApplyResult> {
    return this.runExclusive(async () => {
      const previousYaml = await this.readRaw()
      const result = applyPatch(previousYaml, patch)
      if (result.conflicts.length) {
        throw new HostedConflictError(
          'config changed since the editor opened it',
          result.conflicts,
        )
      }
      if (!result.applied) {
        const snapshot = await this.snapshotFromYaml(previousYaml)
        return {
          profile: snapshot.profile,
          activeId: HOSTED_PROFILE_ID,
          revision: snapshot.revision,
          kernel: await this.kernelState(),
        }
      }
      const nextYaml = result.document.yaml
      this.assertNoNewDiagnostics(previousYaml, nextYaml)
      await this.validateWithMihomo(nextYaml)
      await this.backup(previousYaml)
      await this.atomicWrite(nextYaml)
      try {
        await this.api.reloadConfig({
          configPath: this.configPath,
          homeDir: this.homeDir,
        })
      } catch (error) {
        await this.atomicWrite(previousYaml).catch(() => {})
        await this.api
          .reloadConfig({ configPath: this.configPath, homeDir: this.homeDir })
          .catch(() => {})
        throw new HostedApplyError(
          `mihomo reload failed; previous config restored: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
      const snapshot = await this.snapshotFromYaml(nextYaml, {
        revision: result.document.revision,
        diagnostics: result.document.diagnostics,
      })
      return {
        profile: snapshot.profile,
        activeId: HOSTED_PROFILE_ID,
        revision: snapshot.revision,
        kernel: await this.kernelState(),
      }
    })
  }

  // ---- Routing / rule-provider / proxy-provider management ----

  async getRouting(): Promise<{
    rules: string[]
    ruleProviders: Record<string, ConfigObject>
    proxyProviders: string[]
  }> {
    const raw = await this.readRaw()
    let proxyProviders: string[] = []
    try {
      proxyProviders = getProxyProviderNames(raw)
    } catch {
      proxyProviders = []
    }
    return {
      rules: getRules(raw),
      ruleProviders: getRuleProviders(raw),
      proxyProviders,
    }
  }

  private async loadSubscription(input: string): Promise<{
    parsed: ParsedSubscription
    proxies: ReturnType<typeof dedupeProxyNames>
  }> {
    const parsed = await fetchSubscription(input, {
      ...this.subscriptionOptions,
      fetch: this.fetchImpl,
    })
    if (!parsed.proxies.length) {
      throw new HostedConfigError(
        parsed.errors[0]?.message
          ? `subscription contains no usable proxies: ${parsed.errors[0].message}`
          : 'subscription contains no usable proxies',
      )
    }
    return {
      parsed,
      proxies: dedupeProxyNames(parsed.proxies),
    }
  }

  async previewProxyProvider(
    input: ProxyProviderPreviewInput,
  ): Promise<ProxyProviderPreview> {
    try {
      if (input.kind === 'protocol') {
        const proxy = parseShareLink(input.input)
        return {
          kind: 'protocol',
          format: 'uri',
          proxies: summarizeProxies([proxy]),
          errors: [],
          suggestedName: proxy.name,
          total: 1,
        }
      }
      const { parsed, proxies } = await this.loadSubscription(input.input)
      let suggestedName = ''
      try {
        suggestedName = new URL(input.input.trim()).hostname.replace(
          /^www\./,
          '',
        )
      } catch {
        // ignore
      }
      return {
        kind: 'subscription',
        format: parsed.format,
        proxies: summarizeProxies(proxies),
        errors: parsed.errors,
        suggestedName: suggestedName || undefined,
        total: proxies.length,
      }
    } catch (error) {
      if (error instanceof HostedConfigError) throw error
      throw new HostedConfigError(summarizeShareError(error), 400)
    }
  }

  async addProxyProvider(
    input: AddProxyProviderInput,
    options: { publicBaseUrl?: string } = {},
  ): Promise<{
    name: string
    provider: ConfigObject
    proxyCount: number
    providerFile?: string
    kernel: HostedKernelState
  }> {
    const name = input.name.trim()
    if (!name) throw new HostedConfigError('provider name is required')
    if (/[\r\n]/.test(name)) {
      throw new HostedConfigError('provider name must not contain newlines')
    }
    const raw = await this.readRaw()
    const existing = getProxyProviderNamesInternal(raw)
    if (existing.includes(name)) {
      throw new HostedConflictError(`proxy-provider "${name}" already exists`)
    }

    let proxies
    try {
      if (input.kind === 'protocol') {
        proxies = [parseShareLink(input.input)]
      } else {
        const loaded = await this.loadSubscription(input.input)
        proxies = loaded.proxies
      }
    } catch (error) {
      if (error instanceof HostedConfigError) throw error
      throw new HostedConfigError(summarizeShareError(error), 400)
    }

    const filename = providerFileName(name)
    const relativePath = `proxies/${filename}`
    const provider: ConfigObject = {
      type: input.kind === 'protocol' ? 'file' : 'http',
      path: relativePath,
    }
    if (input.kind === 'subscription') {
      const base = (
        options.publicBaseUrl ||
        this.fallbackPublicBaseUrl ||
        ''
      ).replace(/\/+$/, '')
      if (!base) {
        throw new HostedConfigError(
          'companion public URL is required to create a subscription provider',
          500,
        )
      }
      provider.url = `${base}/api/control/hosted/subscriptions/convert?url=${encodeURIComponent(input.input.trim())}`
      provider.interval = input.interval ?? 86400
      if (input.proxy !== undefined && input.proxy.trim()) {
        provider.proxy = input.proxy.trim()
      }
    }
    if (input.prefix?.trim()) {
      provider.override = { 'additional-prefix': input.prefix.trim() }
    }

    const providerFile = join(this.homeDir, 'proxies', filename)
    const providerFileContent = `${stringify({ proxies }, { lineWidth: 0 })}`
    const existed = await stat(providerFile).then(
      () => true,
      () => false,
    )
    await mkdir(dirname(providerFile), { recursive: true })
    // For subscriptions the cache file will be managed by mihomo; for a
    // protocol provider the file is the source of truth.
    if (input.kind === 'protocol') {
      await writeFile(providerFile, providerFileContent, { mode: 0o600 })
    }

    try {
      const result = await this.mutateConfig((yaml) => {
        const nextYaml = addProxyProvider(yaml, name, provider)
        return {
          yaml: nextYaml,
          result: { provider, proxyCount: proxies.length },
        }
      })
      if (input.kind === 'subscription') {
        // Kick off the first fetch; failures here surface when the user
        // refreshes the provider rather than failing the config write.
        await this.api.updateProxyProvider(name).catch(() => {})
      }
      return {
        name,
        provider,
        proxyCount: result.proxyCount,
        ...(input.kind === 'protocol' ? { providerFile: relativePath } : {}),
        kernel: result.kernel,
      }
    } catch (error) {
      if (input.kind === 'protocol' && !existed) {
        await rm(providerFile, { force: true }).catch(() => {})
      }
      throw error
    }
  }

  async convertSubscription(input: string): Promise<string> {
    const { proxies } = await this.loadSubscription(input)
    return stringify({ proxies }, { lineWidth: 0 })
  }

  private resolveExternalUiPath(settings: { externalUi?: string }): {
    uiDirName: string
    uiDirPath: string
    configJsPath: string
  } {
    const uiDirName = settings.externalUi?.trim() || 'ui'
    if (
      uiDirName === '.' ||
      uiDirName === '..' ||
      !/^[\w.-]+$/.test(uiDirName)
    ) {
      throw new HostedConfigError(
        `invalid external-ui directory in config.yaml: ${uiDirName}`,
      )
    }
    const uiDirPath = resolve(this.homeDir, uiDirName)
    if (!uiDirPath.startsWith(`${resolve(this.homeDir)}${sep}`)) {
      throw new HostedConfigError('external-ui directory escapes mihomo home')
    }
    return {
      uiDirName,
      uiDirPath,
      configJsPath: join(uiDirPath, 'config.js'),
    }
  }

  private async canWriteConfigJs(
    uiDirPath: string,
    configJsPath: string,
  ): Promise<boolean> {
    try {
      if (!existsSync(uiDirPath)) return false
      try {
        await access(uiDirPath, constants.W_OK)
        return true
      } catch {
        // The directory may still be read-only while the existing file is
        // itself writable.
      }
      if (existsSync(configJsPath)) {
        await access(configJsPath, constants.W_OK)
        return true
      }
      return false
    } catch {
      return false
    }
  }

  async getMihomoWebUiStatus(input: {
    serviceUrl: string
    token: string
  }): Promise<MihomoWebUiStatus> {
    const raw = await this.readRaw()
    const settings = getMihomoWebUiSettings(raw)
    const serviceUrl = input.serviceUrl.replace(/\/+$/, '')
    const { uiDirName, uiDirPath, configJsPath } =
      this.resolveExternalUiPath(settings)
    const configJsExists = existsSync(configJsPath)
    let configJsContent = ''
    try {
      if (configJsExists) configJsContent = await readFile(configJsPath, 'utf8')
    } catch {
      configJsContent = ''
    }
    const controlBase = `${serviceUrl}/api/control`
    const deployed =
      configJsContent.includes('controlBase') &&
      configJsContent.includes(controlBase) &&
      (!input.token || configJsContent.includes(input.token))
    return {
      serviceUrl,
      controlBase,
      token: input.token,
      mihomoApiUrl: this.api.baseUrl,
      externalUi: settings.externalUi,
      externalUiUrl: settings.externalUiUrl,
      uiDirName,
      uiDirPath,
      configJsPath,
      configJsExists,
      writable: await this.canWriteConfigJs(uiDirPath, configJsPath),
      uiUrl: `${this.api.baseUrl}/ui/`,
      deployed,
    }
  }

  async configureMihomoWebUi(input: {
    serviceUrl: string
    token: string
  }): Promise<MihomoWebUiStatus> {
    const raw = await this.readRaw()
    const settings = getMihomoWebUiSettings(raw)
    const serviceUrl = input.serviceUrl.replace(/\/+$/, '')
    const { uiDirPath, configJsPath } = this.resolveExternalUiPath(settings)
    if (!existsSync(uiDirPath)) {
      throw new HostedConfigError(
        `external-ui directory does not exist: ${uiDirPath}`,
        400,
      )
    }
    const runtimeConfig = {
      defaultBackendURL: this.api.baseUrl,
      controlBase: `${serviceUrl}/api/control`,
      controlToken: input.token,
    }
    const content = `window.__METACUBEXD_CONFIG__ = ${JSON.stringify(runtimeConfig, null, 2)}\n`
    const tempPath = join(
      uiDirPath,
      `.config.js.${process.pid}.${++tempCounter}.tmp`,
    )
    try {
      await writeFile(tempPath, content, { mode: 0o644 })
      await rename(tempPath, configJsPath)
    } catch {
      await rm(tempPath, { force: true }).catch(() => {})
      try {
        await writeFile(configJsPath, content, 'utf8')
      } catch (fallbackError) {
        const detail =
          fallbackError instanceof Error
            ? fallbackError.message
            : String(fallbackError)
        throw new HostedConfigError(
          `unable to write ${configJsPath}: ${detail}. Make the mihomo UI directory writable by the companion user (for example: sudo chown -R $(whoami) "${uiDirPath}").`,
          403,
        )
      }
    }
    return this.getMihomoWebUiStatus({
      serviceUrl,
      token: input.token,
    })
  }

  async deleteProxyProvider(
    name: string,
    options: { removeGroupReferences?: boolean } = {},
  ): Promise<{
    name: string
    removedGroupReferences: number
    kernel: HostedKernelState
  }> {
    const raw = await this.readRaw()
    if (!getProxyProviderNames(raw).includes(name)) {
      throw new HostedConfigError(`proxy-provider "${name}" was not found`, 404)
    }
    const referencingGroups = findProxyProviderGroupReferences(raw, name)
    if (referencingGroups.length && !options.removeGroupReferences) {
      throw new HostedConflictError(
        `proxy-provider "${name}" is referenced by ${referencingGroups.length} proxy group(s)`,
        [],
        {
          code: 'proxy-provider-in-use',
          count: referencingGroups.length,
          groups: referencingGroups,
        },
      )
    }
    const result = await this.mutateConfig((yaml) => {
      const deleted = deleteProxyProvider(yaml, name, {
        removeGroupReferences: options.removeGroupReferences,
      })
      return {
        yaml: deleted.yaml,
        result: {
          removedGroupReferences: deleted.removedGroupReferences,
        },
      }
    })
    return {
      name,
      removedGroupReferences: result.removedGroupReferences,
      kernel: result.kernel,
    }
  }

  async addRule(input: {
    rule: string
    position?: RuleInsertPosition
  }): Promise<{ rules: string[]; kernel: HostedKernelState }> {
    const line = input.rule.trim()
    if (!isValidRuleLine(line)) {
      throw new HostedConfigError('rule is missing required fields')
    }
    const result = await this.mutateConfig((yaml) => {
      const nextYaml = insertRule(yaml, line, input.position ?? 'before-match')
      return { yaml: nextYaml, result: { rules: getRules(nextYaml) } }
    })
    return { rules: result.rules, kernel: result.kernel }
  }

  async setRuleOrder(
    orderedRules: string[],
  ): Promise<{ rules: string[]; kernel: HostedKernelState }> {
    if (
      !Array.isArray(orderedRules) ||
      !orderedRules.every((item) => typeof item === 'string')
    ) {
      throw new HostedConfigError('rules must be an array of strings')
    }
    const result = await this.mutateConfig((yaml) => {
      const nextYaml = setRuleOrder(yaml, orderedRules)
      return { yaml: nextYaml, result: { rules: getRules(nextYaml) } }
    })
    return { rules: result.rules, kernel: result.kernel }
  }

  async addRuleProvider(input: AddRuleProviderInput): Promise<{
    name: string
    provider: ConfigObject
    rules: string[]
    kernel: HostedKernelState
  }> {
    const name = input.name.trim()
    if (!name) throw new HostedConfigError('provider name is required')
    if (name.includes(',') || /\s/.test(name)) {
      throw new HostedConfigError(
        'provider name must not contain commas or whitespace',
      )
    }
    if (input.rulePolicy !== undefined && !input.rulePolicy.trim()) {
      throw new HostedConfigError('rule policy must not be empty')
    }
    try {
      const result = await this.mutateConfig((yaml) => {
        const nextYaml = addRuleProvider(yaml, name, input.provider, {
          rulePolicy: input.rulePolicy?.trim(),
          position: input.position,
        })
        return {
          yaml: nextYaml,
          result: {
            provider: getRuleProviders(nextYaml)[name] ?? {},
            rules: getRules(nextYaml),
          },
        }
      })
      return {
        name,
        provider: result.provider,
        rules: result.rules,
        kernel: result.kernel,
      }
    } catch (error) {
      if (error instanceof HostedValidationError) throw error
      if (error instanceof YamlEditError) {
        throw new HostedConfigError(error.message, 400)
      }
      throw error
    }
  }

  async deleteRuleProvider(
    name: string,
    options: { removeReferencingRules?: boolean } = {},
  ): Promise<{
    name: string
    removedRules: number
    rules: string[]
    kernel: HostedKernelState
  }> {
    const raw = await this.readRaw()
    if (!getRuleProviderNames(raw).includes(name)) {
      throw new HostedConfigError(`rule-provider "${name}" was not found`, 404)
    }
    const referencing = findRuleProviderRuleIndices(getRules(raw), name)
    if (referencing.length && !options.removeReferencingRules) {
      throw new HostedConflictError(
        `rule-provider "${name}" is referenced by ${referencing.length} rule(s)`,
        [],
        { code: 'rule-provider-in-use', count: referencing.length },
      )
    }
    const result = await this.mutateConfig((yaml) => {
      const deleted = deleteRuleProvider(yaml, name, {
        removeReferencingRules: options.removeReferencingRules,
      })
      return {
        yaml: deleted.yaml,
        result: {
          removedRules: deleted.removedRules,
          rules: getRules(deleted.yaml),
        },
      }
    })
    return {
      name,
      removedRules: result.removedRules,
      rules: result.rules,
      kernel: result.kernel,
    }
  }

  async updateRuleProviderPayload(
    name: string,
    payload: string[],
  ): Promise<{
    name: string
    provider: ConfigObject
    kernel: HostedKernelState
  }> {
    if (
      !Array.isArray(payload) ||
      payload.some((line) => typeof line !== 'string')
    ) {
      throw new HostedConfigError('payload must be an array of strings')
    }
    const cleaned = payload.map((line) => line.trim()).filter(Boolean)
    const result = await this.mutateConfig((yaml) => {
      const nextYaml = updateRuleProviderPayload(yaml, name, cleaned)
      return {
        yaml: nextYaml,
        result: { provider: getRuleProviders(nextYaml)[name] ?? {} },
      }
    })
    if (result.provider.type === 'inline') {
      await this.api.updateRuleProvider(name).catch(() => {})
    }
    return { name, provider: result.provider, kernel: result.kernel }
  }
}

function getProxyProviderNamesInternal(yaml: string): string[] {
  return getProxyProviderNames(yaml)
}
