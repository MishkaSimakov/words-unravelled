#!/usr/bin/env node
// Step 4: looks up the reference links of entries (Wiktionary, Wikipedia, Etymonline…) and saves
// them in data/entries.json, in each entry's `refs` (toolkit/src/model/refs.js).
//
//   node ingest/4-refs/refs.js <video_id>     step 4: the episode's entries not looked up yet
//   node ingest/4-refs/refs.js --missing      every entry, in the sources it isn't looked up in
//   node ingest/4-refs/refs.js --slug S...    these entries, looked up again (their links replaced)
//
// Options: --source ID (only these sources), --no-judge (keep what the sources found, with no
// model to check names), --model M (the judge's), --review FILE (also write every decision,
// with its reason, to FILE).
//
// Each source (sources/) finds a page or none; the links a source can't decide by itself go to
// the judge (judge.js), which costs Claude usage: a few cents an episode. Links are only added
// to sources an entry hasn't been looked up in, so links set by hand stay, except with --slug.
// As step 4 it writes runs/<id>/4-refs.json (every decision, and the judge's cost), and a
// failure undoes the run like any step after 3.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { errors, introduced } from '../../toolkit/src/checks/problems.js'
import { formatJson, loadData, saveData } from '../../toolkit/src/io/files.js'
import { REF_IDS, orderedRefs, refsMissing } from '../../toolkit/src/model/refs.js'
import { abortRun, runStep } from '../lib/fail.js'
import { DATA, INGEST, ROOT, StepError, checkVideoId, runFile } from '../lib/paths.js'
import { readRecord } from '../lib/record.js'
import { getJson, getText } from './http.js'
import { JUDGE_MODEL, judge } from './judge.js'
import { SOURCES } from './sources/index.js'

const STEP = 'Step 4 (refs)'
const log = (message) => process.stderr.write(`${message}\n`)

/**
 * Looks up `wanted` (Map from slug to the source ids to look up) among `entries`, then lets the
 * judge decide what the sources couldn't. Returns { found: Map slug -> { source: { url, why } },
 * cost, calls }; a source whose check failed is left out, so the entry stays not looked up in it.
 */
export async function lookUp(entries, wanted, { judging = true, model = JUDGE_MODEL, ctx } = {}) {
  const found = new Map()
  const checks = []
  for (const source of SOURCES) {
    const these = entries.filter((e) => wanted.get(e.slug)?.includes(source.id))
    if (!these.length) continue
    const start = Date.now()
    log(`${source.id}: ${these.length} entries…`)
    const results = await source.resolve(these, ctx)
    for (const e of these) {
      const r = results.get(e.slug)
      if (r.check && judging) checks.push({ entry: e, source: source.id, options: r.check.options, result: r })
      else setFound(found, e.slug, source.id, { url: r.url, why: r.why })
    }
    log(`${source.id}: ${[...results.values()].filter((r) => r.url || r.check).length} with a page or candidates, in ${Math.round((Date.now() - start) / 1000)} s`)
  }
  if (!checks.length) return { found, cost: 0, calls: 0 }

  log(`judge (${model}): ${checks.length} links of ${new Set(checks.map((c) => c.entry.slug)).size} entries…`)
  let { picks, cost, calls } = await judge(checks, { model, log })
  // One more try for the links left undecided: a failed call, or an answer the model left out.
  const again = checks.filter((c) => !picks.has(`${c.entry.slug}|${c.source}`))
  if (again.length) {
    log(`judge: ${again.length} links undecided, asking again…`)
    const second = await judge(again, { model, log })
    for (const [k, v] of second.picks) picks.set(k, v)
    cost += second.cost
    calls += second.calls
  }
  for (const c of checks) {
    const p = picks.get(`${c.entry.slug}|${c.source}`)
    if (!p) continue
    const chosen = p.pick ? c.options[p.pick - 1] : null
    const why = `${c.result.why}; judge: ${chosen ? `"${chosen.label.slice(0, 80)}"` : 'none'}, ${p.reason}`
    setFound(found, c.entry.slug, c.source, { url: chosen?.url ?? null, why })
  }
  return { found, cost, calls }
}

function setFound(found, slug, source, r) {
  if (!found.has(slug)) found.set(slug, {})
  found.get(slug)[source] = r
}

/** `data` with the links of `found` in its entries' refs. */
export function withRefs(data, found) {
  const entries = data.entries.map((e) => {
    const f = found.get(e.slug)
    if (!f) return e
    const refs = { ...(e.refs ?? {}) }
    for (const [source, r] of Object.entries(f)) refs[source] = r.url
    const { mentions, ...rest } = e
    return { ...rest, refs: orderedRefs(refs), mentions }
  })
  return { ...data, entries }
}

/** The decisions, for review: [{ slug, term, category, language, refs: { source: { url, why } } }]. */
const decisions = (data, found) =>
  data.entries.filter((e) => found.has(e.slug)).map((e) => ({ slug: e.slug, term: e.term, category: e.category, language: e.language, refs: found.get(e.slug) }))

async function main() {
  const { values: args, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      missing: { type: 'boolean' },
      slug: { type: 'string', multiple: true },
      source: { type: 'string', multiple: true },
      'no-judge': { type: 'boolean' },
      model: { type: 'string', default: JUDGE_MODEL },
      review: { type: 'string' },
    },
  })
  const modes = [positionals.length > 0, Boolean(args.missing), Boolean(args.slug)].filter(Boolean).length
  if (modes !== 1 || positionals.length > 1) throw new StepError('Usage: refs.js <video_id> | --missing | --slug SLUG... [--source ID]... [--no-judge] [--model M] [--review FILE]')
  const sources = args.source ?? REF_IDS
  for (const id of sources) if (!SOURCES.some((s) => s.id === id)) throw new StepError(`No source "${id}"; the sources are ${REF_IDS.join(', ')}.`)

  const id = positionals.length ? checkVideoId(positionals[0]) : null
  if (id) {
    const record = runFile(id, 'record')
    if (!existsSync(record) || !readRecord(record).finished) throw new StepError(`No finished extraction of ${id} (${relative(ROOT, record)}). Run step 3 first.`)
    if (existsSync(runFile(id, 'refs'))) throw new StepError(`${relative(ROOT, runFile(id, 'refs'))} exists: the links were looked up already.`)
  }

  const data = loadData(DATA)
  const wanted = new Map()
  for (const e of data.entries) {
    if (args.slug) continue
    if (id && !e.mentions.some((m) => m.episode_id === id)) continue
    const missing = refsMissing(e).filter((s) => sources.includes(s))
    if (missing.length) wanted.set(e.slug, missing)
  }
  for (const slug of args.slug ?? []) {
    if (!data.entries.some((e) => e.slug === slug)) throw new StepError(`No entry "${slug}".`)
    wanted.set(slug, sources)
  }
  if (!wanted.size) return log('Every entry asked for is looked up in every source already.')

  const run = async () => {
    const ctx = { getJson, getText, cacheDir: join(INGEST, '4-refs', 'cache') }
    const { found, cost, calls } = await lookUp(data.entries, wanted, { judging: !args['no-judge'], model: args.model, ctx })
    const after = withRefs(data, found)
    const bad = errors(introduced(data, after, { warnings: false }))
    if (bad.length) throw new Error(`the links would make the data invalid: ${bad.slice(0, 5).map((p) => p.message).join(' ')}`)
    saveData(DATA, after)
    const review = { judge: { model: args.model, calls, cost_usd: Number(cost.toFixed(4)) }, entries: decisions(after, found) }
    if (id) writeFileSync(runFile(id, 'refs'), formatJson(review))
    if (args.review) {
      mkdirSync(dirname(args.review), { recursive: true })
      writeFileSync(args.review, formatJson(review))
    }
    const linked = Object.fromEntries(sources.map((s) => [s, [...found.values()].filter((f) => f[s]?.url).length]))
    const left = [...wanted].filter(([slug, ss]) => ss.some((s) => !found.get(slug)?.[s])).length
    console.log(
      `${id ? `${STEP}: ` : ''}looked up ${wanted.size} entries; with a page: ${Object.entries(linked).map(([s, n]) => `${s} ${n}`).join(', ')}; ` +
        `judge: ${calls} calls, $${cost.toFixed(2)}${left ? `; ${left} entries left not looked up (a failed check): run again with --missing` : ''}.`,
    )
    if (id && left) throw new Error(`${left} entries could not be checked`)
  }
  if (!id) return run()
  try {
    await run()
  } catch (error) {
    abortRun(id, STEP, error.message)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runStep(main)
