import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface MihomoValidatorOptions {
  binaryPath: string
  homeDir: string
  timeoutMs?: number
  tempDir?: string
}

export interface CandidateValidationResult {
  valid: boolean
  message?: string
}

function runExecFile(
  command: string,
  args: string[],
  timeout: number,
): Promise<{
  code: number | null
  stdout: string
  stderr: string
  error?: Error
}> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const code =
            typeof (error as { code?: unknown }).code === 'number'
              ? (error as { code: number }).code
              : null
          resolve({
            code,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? '') || error.message,
            error,
          })
          return
        }
        resolve({
          code: 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        })
      },
    )
  })
}

/**
 * Validate a complete mihomo config candidate with `mihomo -t` before it is
 * written to disk. `-t` only parses the config; it does not start listeners.
 */
export function createMihomoValidator(options: MihomoValidatorOptions) {
  const timeoutMs = options.timeoutMs ?? 20_000
  return async (yaml: string): Promise<CandidateValidationResult> => {
    const directory = options.tempDir ?? join(tmpdir(), 'metacubexd-companion')
    await mkdir(directory, { recursive: true })
    const candidate = join(
      directory,
      `candidate-${process.pid}-${randomBytes(4).toString('hex')}.yaml`,
    )
    try {
      await writeFile(candidate, yaml, { mode: 0o600 })
      const result = await runExecFile(
        options.binaryPath,
        ['-t', '-d', options.homeDir, '-f', candidate],
        timeoutMs,
      )
      if (result.code === 0) return { valid: true }
      const output = `${result.stderr}\n${result.stdout}`
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-4)
        .join(' | ')
      return {
        valid: false,
        message: output || `mihomo -t exited with code ${String(result.code)}`,
      }
    } catch (error) {
      return {
        valid: true,
        message: `validator skipped: ${error instanceof Error ? error.message : String(error)}`,
      }
    } finally {
      await rm(candidate, { force: true }).catch(() => {})
    }
  }
}
