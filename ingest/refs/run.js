#!/usr/bin/env node
// Finds the reference links (Wiktionary, Wikipedia, Etymonline…) of entries and writes them,
// with how each was decided, to a file for review. It doesn't change data/.
//
//   node ingest/refs/run.js [--source ID]... [--slug SLUG]... [--sample N] [--out FILE]
//
// --source  only these sources (default: all, see sources/index.js)
// --slug    only these entries (default: all)
// --sample  a random sample of N entries, the same for the same N
// --out     where to write (default: ingest/refs/out/refs.json)
//
// It only reads public pages and APIs: no Claude usage.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadData } from '../../toolkit/src/io/files.js'
import { DATA, INGEST } from '../lib/paths.js'
import { getJson, getText } from './http.js'
import { SOURCES } from './sources/index.js'

const REFS = join(INGEST, 'refs')

const { values: args } = parseArgs({
  options: {
    source: { type: 'string', multiple: true },
    slug: { type: 'string', multiple: true },
    sample: { type: 'string' },
    out: { type: 'string', default: join(REFS, 'out', 'refs.json') },
  },
})

const sources = args.source ? args.source.map((id) => SOURCES.find((s) => s.id === id) ?? fail(`No source "${id}".`)) : SOURCES
let entries = loadData(DATA).entries
if (args.slug) entries = args.slug.map((slug) => entries.find((e) => e.slug === slug) ?? fail(`No entry "${slug}".`))
if (args.sample) entries = sample(entries, Number(args.sample))

const ctx = { getJson, getText, cacheDir: join(REFS, 'cache') }
const found = {}
for (const source of sources) {
  const start = Date.now()
  process.stderr.write(`${source.name}: ${entries.length} entries… `)
  found[source.id] = await source.resolve(entries, ctx)
  const n = [...found[source.id].values()].filter((r) => r.url).length
  process.stderr.write(`${n} with a page, in ${Math.round((Date.now() - start) / 1000)} s\n`)
}

const out = entries.map((e) => ({
  slug: e.slug,
  term: e.term,
  ...(e.gloss ? { gloss: e.gloss } : {}),
  original: e.original,
  language: e.language,
  category: e.category,
  refs: Object.fromEntries(sources.map((s) => [s.id, found[s.id].get(e.slug)])),
}))
mkdirSync(dirname(args.out), { recursive: true })
writeFileSync(args.out, JSON.stringify(out, null, 1) + '\n')
process.stderr.write(`Wrote ${args.out}\n`)

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

// A random sample, the same for the same size (a seeded shuffle).
function sample(list, n) {
  let seed = n
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, n)
}
