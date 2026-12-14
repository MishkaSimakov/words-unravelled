// The judge: a model decides every link (judge.md). For each entry it reads the entry's fields
// and notes and, per source, the candidates the source describes, and picks one or none. It asks
// twice, with the entries and the candidates in different orders, and keeps a link only when
// both answers pick the same page: a page picked once is too often wrong.

import { readFileSync } from 'node:fs'
import { MODEL, inCalls, runClaude } from './claude.js'
import { REF_IDS } from '../../toolkit/src/model/refs.js'
import { cut, fieldsOf, notesOf } from './terms.js'

const PER_CALL = 8
const BUDGET = 6000 // characters of an entry's text (about 1,500 tokens): less detail until it fits
const LEVELS = 5
const RUNS = 2
const PROMPT = readFileSync(new URL('judge.md', import.meta.url), 'utf8')
const SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { entry: { type: 'integer' }, source: { type: 'string', enum: REF_IDS }, pick: { type: 'integer' }, reason: { type: 'string' } },
        required: ['entry', 'source', 'pick', 'reason'],
      },
    },
  },
  required: ['answers'],
}

/** A seeded shuffle: `shuffler(seed)(list, key)` reorders `list` the same way for the same seed and key. */
export function shuffler(seed) {
  return (list, key) => {
    let h = 2166136261
    for (const c of `${seed}|${key}`) h = Math.imul(h ^ c.codePointAt(0), 16777619)
    const next = () => {
      h = (h + 0x6d2b79f5) | 0
      let t = Math.imul(h ^ (h >>> 15), 1 | h)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const out = [...list]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
}

/**
 * The judge's text about an entry and its candidates (`found`: [{ source, candidates }], the
 * sources' modules and what they found), at the most detail that fits BUDGET, with each
 * source's options: { text, options: { [id]: [{ url, label, via }] } }. "Entry N" is numbered later.
 */
export function describeEntry(entry, found, shuffle) {
  let text, options
  for (let level = 0; level < LEVELS; level++) {
    const lines = ['### Entry N', fieldsOf(entry), 'Notes:', ...notesOf(entry).map((t) => `- ${cut(t, 350)}`)]
    options = {}
    for (const { source, candidates } of found) {
      const d = source.describe(entry, candidates, level, (list) => shuffle(list, `${entry.slug}|${source.id}`))
      lines.push(...d.lines)
      options[source.id] = d.options
    }
    text = lines.join('\n')
    if (text.length <= BUDGET) break
  }
  return { text, options }
}

/**
 * One judgement of `jobs` ([{ entry, found }]) with the shuffle of `seed`, asking again once for
 * the answers missing or invalid. Returns { picks: Map from "slug|source" to { option, reason }
 * (option null for none), cost, calls }.
 */
async function judgeOnce(jobs, seed, { model, log, run }) {
  const shuffle = shuffler(seed)
  const items = shuffle(jobs, 'entries').map(({ entry, found }) => ({ entry, ...describeEntry(entry, found, shuffle) }))
  const picks = new Map()
  const ask = async (batch) => {
    const parts = batch.map((it, i) => `${it.text.replace('### Entry N', `### Entry ${i + 1}`)}\nAnswer for: ${it.want.join(', ')}`)
    const text = `Decide the links for these ${batch.length} entries. Answer once for every entry and every source named in its "Answer for" line.\n\n${parts.join('\n\n')}\n`
    const out = await run({ model, system: PROMPT, schema: SCHEMA, text })
    for (const a of out.answers) {
      const it = batch[a.entry - 1]
      const options = it?.want.includes(a.source) ? it.options[a.source] : null
      const key = `${it?.entry.slug}|${a.source}`
      if (!options || !Number.isInteger(a.pick) || a.pick < 0 || a.pick > options.length || picks.has(key)) continue
      picks.set(key, { option: a.pick ? options[a.pick - 1] : null, reason: a.reason })
    }
    return out.cost
  }
  const unanswered = () => items.map((it) => ({ ...it, want: Object.keys(it.options).filter((s) => !picks.has(`${it.entry.slug}|${s}`)) })).filter((it) => it.want.length)
  let { cost, calls } = await inCalls(unanswered(), PER_CALL, ask, { label: `judge ${seed}`, log })
  const again = unanswered()
  if (again.length) {
    const second = await inCalls(again, PER_CALL, ask, { label: `judge ${seed}, again`, log })
    cost += second.cost
    calls += second.calls
  }
  return { picks, cost, calls }
}

const said = (p) => `${p.option ? `"${p.option.label}"` : 'none'}, ${p.reason}`

/**
 * Judges `jobs` ([{ entry, found: [{ source, candidates }] }], only sources with candidates)
 * RUNS times. Returns { decided: Map from slug to { [id]: { url, why } }, cost, calls }: the url
 * of the page every run picked, or null; a link some run left unanswered is left out.
 */
export async function judge(jobs, { model = MODEL, log = () => {}, run = runClaude } = {}) {
  const runs = []
  for (let seed = 1; seed <= RUNS; seed++) runs.push(await judgeOnce(jobs, seed, { model, log, run }))
  const decided = new Map()
  for (const { entry, found } of jobs) {
    for (const { source } of found) {
      const picks = runs.map((r) => r.picks.get(`${entry.slug}|${source.id}`))
      if (picks.some((p) => !p)) continue
      const url = picks.every((p) => p.option && p.option.url === picks[0].option?.url) ? picks[0].option.url : null
      const how = url ? `${picks[0].option.label} (found by ${picks[0].option.via}); ` : ''
      if (!decided.has(entry.slug)) decided.set(entry.slug, {})
      decided.get(entry.slug)[source.id] = { url, why: `${how}judge: ${picks.map((p, i) => `${i + 1}. ${said(p)}`).join('; ')}` }
    }
  }
  return { decided, cost: runs.reduce((n, r) => n + r.cost, 0), calls: runs.reduce((n, r) => n + r.calls, 0) }
}
