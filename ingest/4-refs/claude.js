// The model calls of step 4 (propose.js, judge.js): `claude -p` with no tools, no MCP servers,
// no settings and no CLAUDE.md, in an empty directory, with structured output (--json-schema):
// it reads text from the web and only answers. They cost real Claude usage.

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const MODEL = 'claude-haiku-5-5'
const PARALLEL = 4
const MAX_COST_PER_CALL = 1 // dollars: a call that would cost more is stopped

/** One `claude -p` call with the system prompt `system`, answering `schema`: { answers, cost }. */
export function runClaude({ model, system, schema, text }) {
  const cwd = mkdtempSync(join(tmpdir(), 'wordhoard-refs-'))
  const args = [
    '-p',
    '--model', model,
    '--system-prompt', system,
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--max-budget-usd', String(MAX_COST_PER_CALL),
    '--output-format', 'json',
    '--json-schema', JSON.stringify(schema),
  ]
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_BIN ?? 'claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', reject)
    child.on('close', (code) => {
      rmSync(cwd, { recursive: true, force: true })
      let result
      try {
        result = JSON.parse(stdout)
      } catch {
        return reject(new Error(`claude exited with ${code}: ${(stderr || stdout).trim().slice(0, 300)}`))
      }
      const cost = result.total_cost_usd ?? 0
      const answers = result.structured_output?.answers
      if (result.is_error || !Array.isArray(answers)) return reject(Object.assign(new Error(`claude gave no answers: ${String(result.result ?? result.subtype).slice(0, 300)}`), { cost }))
      resolve({ answers, cost })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })
}

/**
 * Asks about `items` in calls of `size` items, PARALLEL calls at once: `ask(batch)` makes one
 * call and returns its cost. A failed call is logged and its items left unanswered. Returns
 * { cost, calls }.
 */
export async function inCalls(items, size, ask, { label, log }) {
  const queue = []
  for (let i = 0; i < items.length; i += size) queue.push(items.slice(i, i + size))
  const total = queue.length
  let cost = 0
  let done = 0
  await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, async () => {
    while (queue.length) {
      const batch = queue.shift()
      try {
        cost += await ask(batch)
      } catch (error) {
        cost += error.cost ?? 0
        log(`${label}: a call failed (${error.message.split('\n')[0]}); its ${batch.length} entries are left unanswered`)
      }
      log(`${label}: ${++done}/${total} calls, $${cost.toFixed(2)}`)
    }
  }))
  return { cost, calls: total }
}
