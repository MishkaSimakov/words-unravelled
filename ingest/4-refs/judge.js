// The judge: a model decides the links a source can't decide by itself (a name's page that may be
// about something else of the same name, the articles of a disambiguation page). It reads the
// entry's notes and the candidate pages' descriptions, and keeps one page or none (judge.md).
//
// It runs `claude -p` with no tools, no MCP servers, no settings and no CLAUDE.md, in an empty
// directory, with structured output (--json-schema): it reads text from the web and only
// answers. PER_CALL entries go in one call, PARALLEL calls at once. It costs real Claude usage.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseNote } from '../../toolkit/src/model/links.js'
import { entryName } from '../../toolkit/src/model/schema.js'

export const JUDGE_MODEL = 'claude-haiku-5-5'
const PER_CALL = 25
const PARALLEL = 4
const MAX_COST_PER_CALL = 1 // dollars: a call that would cost more is stopped
const PROMPT = readFileSync(new URL('judge.md', import.meta.url), 'utf8')

const SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { entry: { type: 'integer' }, source: { type: 'string' }, pick: { type: 'integer' }, reason: { type: 'string' } },
        required: ['entry', 'source', 'pick', 'reason'],
      },
    },
  },
  required: ['answers'],
}

/** A note as plain text: links become their text. */
const plain = (note) => parseNote(note).map((p) => (typeof p === 'string' ? p : p.text)).join('')

/** The text the model reads for one entry (numbered `n`) and its checks. */
export function describeEntry(n, entry, checks) {
  const facts = [entry.category, entry.language, entry.original && entry.original !== entry.term ? `original form: ${entry.original}` : null].filter(Boolean)
  const notes = entry.mentions.slice(0, 3).map((m) => `- ${plain(m.note)}`)
  const lines = [`Entry ${n}: "${entryName(entry)}" (${facts.join(', ')})`, 'Notes:', ...notes, 'Sources:']
  for (const { source, options } of checks) {
    lines.push(`  ${source}:`, ...options.map((o, i) => `    ${i + 1}. ${o.label}`))
  }
  return lines.join('\n')
}

/**
 * Asks the model about `items` ([{ entry, source, options }]). Returns
 * { picks: Map from "slug|source" to { pick, reason }, cost, calls, failed }: pick 0 means none,
 * otherwise the number of the option (from 1). Items of a failed call are left out of `picks`.
 */
export async function judge(items, { model = JUDGE_MODEL, log = () => {}, run = runClaude } = {}) {
  const byEntry = [...Map.groupBy(items, (it) => it.entry.slug).values()]
  const batches = []
  for (let i = 0; i < byEntry.length; i += PER_CALL) batches.push(byEntry.slice(i, i + PER_CALL))
  const picks = new Map()
  let cost = 0
  let done = 0
  let failed = 0
  const work = async (batch) => {
    const text = batch.map((checks, i) => describeEntry(i + 1, checks[0].entry, checks)).join('\n\n')
    try {
      const out = await run({ model, text })
      cost += out.cost
      for (const a of out.answers) {
        const checks = batch[a.entry - 1]
        const it = checks?.find((c) => c.source === a.source)
        if (!it || !Number.isInteger(a.pick) || a.pick < 0 || a.pick > it.options.length) continue
        picks.set(`${it.entry.slug}|${it.source}`, { pick: a.pick, reason: a.reason })
      }
    } catch (error) {
      failed++
      log(`judge: a call failed (${error.message.split('\n')[0]}); its ${batch.length} entries keep no link to check`)
    }
    done++
    log(`judge: ${done}/${batches.length} calls, $${cost.toFixed(2)}`)
  }
  const queue = [...batches]
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    while (queue.length) await work(queue.shift())
  }))
  return { picks, cost, calls: batches.length, failed }
}

/** One `claude -p` call: { answers, cost }. */
export function runClaude({ model, text }) {
  const cwd = mkdtempSync(join(tmpdir(), 'wordhoard-judge-'))
  const args = [
    '-p',
    '--model', model,
    '--system-prompt', PROMPT,
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--max-budget-usd', String(MAX_COST_PER_CALL),
    '--output-format', 'json',
    '--json-schema', JSON.stringify(SCHEMA),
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
      const answers = result.structured_output?.answers
      if (result.is_error || !Array.isArray(answers)) return reject(new Error(`claude answered no decisions: ${String(result.result ?? result.subtype).slice(0, 300)}`))
      resolve({ answers, cost: result.total_cost_usd ?? 0 })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(`Check these entries.\n\n${text}\n`)
  })
}
