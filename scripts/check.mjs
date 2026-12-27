// Runs every check that exists so far, or only one part: node scripts/check.mjs engine (or app). With --hook it stays quiet when engine/, app/ and shared/ are unchanged
// and reports failure with exit code 2. It also skips the browser tests, which run in the full check and in CI.
// In CI, failed browser tests also become GitHub annotations, and the output of a failed step is not cut.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const hook = process.argv.includes('--hook')
const ci = Boolean(process.env.CI)
const PARTS = ['engine', 'app']
const parts = process.argv.slice(2).filter((arg) => arg !== '--hook')
const unknown = parts.filter((part) => !PARTS.includes(part))
if (unknown.length) {
  // Otherwise a typo would pass without checking anything.
  console.error(`Nieznana część: ${unknown.join(', ')}. Do wyboru: ${PARTS.join(', ')}.`)
  process.exit(1)
}
const run = (cmd, cwd = root) => spawnSync(cmd, { cwd, shell: true, encoding: 'utf8' })

if (hook) {
  const changed = run('git status --porcelain -- engine app shared')
  if (changed.status === 0 && !changed.stdout.trim()) process.exit(0)
}

const checks = []
if (existsSync(join(root, 'engine/pyproject.toml'))) checks.push(['engine', 'uv run ruff check .'], ['engine', 'uv run pytest -q -n auto --maxprocesses 4 --dist worksteal'])
if (existsSync(join(root, 'app/package.json'))) checks.push(['app', 'npm run typecheck'], ['app', 'npm test -- --run'])
if (existsSync(join(root, 'app/playwright.config.ts')) && !hook) checks.push(['app', `npm run test:browser${ci ? ' -- --reporter=line,github' : ''}`])
if (!checks.length && !hook) console.log('Brak engine/ i app/, nie ma jeszcze czego sprawdzać.')

let failed = false
for (const [dir, cmd] of checks) {
  if (parts.length && !parts.includes(dir)) continue
  const r = run(cmd, join(root, dir))
  const ok = r.status === 0
  if (!hook) console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${dir}: ${cmd}`)
  if (!ok) {
    failed = true
    const output = r.stdout + r.stderr
    console.error(`${dir}: ${cmd}\n${ci ? output : output.slice(-4000)}`)
  }
}
process.exit(failed ? (hook ? 2 : 1) : 0)
