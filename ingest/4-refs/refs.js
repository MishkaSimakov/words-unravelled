#!/usr/bin/env node
// Step 4: looks up the reference links of entries (Wiktionary, Wikipedia, Etymonline…) and saves
// them in data/entries.json, in each entry's `refs` (toolkit/src/model/refs.js).
//
//   node ingest/4-refs/refs.js <video_id>     step 4: the episode's entries not looked up yet
//   node ingest/4-refs/refs.js --missing      every entry, in the sources it isn't looked up in
//   node ingest/4-refs/refs.js --slug S...    these entries, looked up again (their links replaced)
//   node ingest/4-refs/refs.js --all          every entry, looked up again (its links replaced)
//
// Options: --source ID (only these sources), --model M (the proposer's and the judge's),
// --review FILE (also write every decision, with its reason, to FILE).
//
// For the entries asked for: a model proposes titles to try (propose.js); each source
// (sources/) finds its candidate pages; the judge (judge.js) picks one or none per source, asked
// twice. A source with no candidates gets null without asking. It costs Claude usage: a few
// cents an episode. Links are only added to sources an entry hasn't been looked up in, so links
// set by hand stay, except with --slug and --all. As step 4 it writes runs/<id>/4-refs.json
// (every decision, and the cost), and a failure undoes the run like any step after 3.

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
import { MODEL, runClaude } from './claude.js'
import { getJson, getText } from './http.js'
import { judge } from './judge.js'
import { propose } from './propose.js'
import { SOURCES } from './sources/index.js'

const STEP = 'Step 4 (refs)'
const log = (message) => process.stderr.write(`${message}\n`)
const seconds = (start) => Math.round((Date.now() - start) / 1000)

/**
 * Looks up `wanted` (Map from slug to the source ids to look up) among `entries`. Returns
 * { found: Map slug -> { source: { url, why } }, cost, calls }; a source left undecided (a
 * failed call, an answer missing after a retry) is left out, so the entry stays not looked up in it.
 */
export async function lookUp(entries, wanted, { model = MODEL, ctx, run = runClaude } = {}) {
  let these = entries.filter((e) => wanted.has(e.slug))
  const asks = (e, id) => wanted.get(e.slug).includes(id)
  let start = Date.now()
  const toPropose = these.filter((e) => asks(e, 'wiktionary') || (asks(e, 'wikipedia') && e.category === 'name'))
  log(`propose (${model}): ${toPropose.length} entries…`)
  const { proposals, cost: proposing, calls: proposeCalls } = await propose(toPropose, { model, log, run })
  // An entry left without proposals is left out, as if its lookup had failed.
  these = these.filter((e) => proposals.has(e.slug) || !toPropose.includes(e))
  log(`propose: done in ${seconds(start)} s`)

  const found = new Map(these.map((e) => [e.slug, []])) // slug -> [{ source, candidates }]
  for (const source of SOURCES) {
    const asked = these.filter((e) => asks(e, source.id))
    if (!asked.length) continue
    start = Date.now()
    log(`${source.id}: ${asked.length} entries…`)
    const candidates = await source.find(asked, proposals, ctx)
    for (const e of asked) found.get(e.slug).push({ source, candidates: candidates.get(e.slug) })
    log(`${source.id}: ${asked.filter((e) => candidates.get(e.slug).length).length} with candidates, in ${seconds(start)} s`)
  }

  const out = new Map()
  const jobs = []
  for (const e of these) {
    const result = {}
    for (const { source, candidates } of found.get(e.slug)) if (!candidates.length) result[source.id] = { url: null, why: 'no candidates' }
    out.set(e.slug, result)
    const withCandidates = found.get(e.slug).filter((f) => f.candidates.length)
    if (withCandidates.length) jobs.push({ entry: e, found: withCandidates })
  }
  start = Date.now()
  log(`judge (${model}): ${jobs.length} entries with candidates…`)
  const { decided, cost: judging, calls: judgeCalls } = await judge(jobs, { model, log, run })
  log(`judge: done in ${seconds(start)} s`)
  for (const [slug, d] of decided) Object.assign(out.get(slug), d)
  return { found: out, cost: proposing + judging, calls: proposeCalls + judgeCalls }
}

/** `data` with the links of `found` in its entries' refs. */
export function withRefs(data, found) {
  const entries = data.entries.map((e) => {
    const f = found.get(e.slug)
    if (!f || !Object.keys(f).length) return e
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
      all: { type: 'boolean' },
      source: { type: 'string', multiple: true },
      model: { type: 'string', default: MODEL },
      review: { type: 'string' },
    },
  })
  const modes = [positionals.length > 0, Boolean(args.missing), Boolean(args.slug), Boolean(args.all)].filter(Boolean).length
  if (modes !== 1 || positionals.length > 1) throw new StepError('Usage: refs.js <video_id> | --missing | --slug SLUG... | --all [--source ID]... [--model M] [--review FILE]')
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
    if (args.all) {
      wanted.set(e.slug, sources)
      continue
    }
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
    const { found, cost, calls } = await lookUp(data.entries, wanted, { model: args.model, ctx })
    const after = withRefs(data, found)
    const bad = errors(introduced(data, after, { warnings: false }))
    if (bad.length) throw new Error(`the links would make the data invalid: ${bad.slice(0, 5).map((p) => p.message).join(' ')}`)
    saveData(DATA, after)
    const review = { model: args.model, calls, cost_usd: Number(cost.toFixed(4)), entries: decisions(after, found) }
    if (id) writeFileSync(runFile(id, 'refs'), formatJson(review))
    if (args.review) {
      mkdirSync(dirname(args.review), { recursive: true })
      writeFileSync(args.review, formatJson(review))
    }
    const linked = Object.fromEntries(sources.map((s) => [s, [...found.values()].filter((f) => f[s]?.url).length]))
    const left = [...wanted].filter(([slug, ss]) => ss.some((s) => !found.get(slug)?.[s])).length
    console.log(
      `${id ? `${STEP}: ` : ''}looked up ${wanted.size} entries; with a page: ${Object.entries(linked).map(([s, n]) => `${s} ${n}`).join(', ')}; ` +
        `${args.model}: ${calls} calls, $${cost.toFixed(2)}${left ? `; ${left} entries left not looked up (a failed call): run again with --missing` : ''}.`,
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
