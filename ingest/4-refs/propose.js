// The proposer: a model reads each entry and proposes page titles to try, besides the spellings
// the sources try anyway (propose.md): the spelling in the language's own script, the lemma, an
// idiom's dictionary form, a Wikipedia article's qualified title ("Thomas Young (scientist)").
// It can't see the wikis: its titles are only looked up, and the judge decides on what they find.

import { readFileSync } from 'node:fs'
import { MODEL, inCalls, runClaude } from './claude.js'
import { cut, fieldsOf, isName, notesOf } from './terms.js'

const PER_CALL = 20
const PROMPT = readFileSync(new URL('propose.md', import.meta.url), 'utf8')
const SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { entry: { type: 'integer' }, wiktionary: { type: 'array', items: { type: 'string' } }, wikipedia: { type: 'array', items: { type: 'string' } } },
        required: ['entry', 'wiktionary', 'wikipedia'],
      },
    },
  },
  required: ['answers'],
}

const describe = (n, e) => [`### Entry ${n}`, fieldsOf(e), ...notesOf(e).map((t) => `- ${cut(t, 300)}`)].join('\n')

// Up to 3 titles, without a "#section" the model may add.
const clean = (titles) => [...new Set((titles ?? []).map((t) => String(t).replace(/#.*$/, '').trim()).filter(Boolean))].slice(0, 3)

/**
 * Proposes titles for `entries`, asking again once for those left unanswered. Returns
 * { proposals: Map from slug to { wiktionary: [titles], wikipedia: [titles] }, cost, calls };
 * an entry still unanswered is left out.
 */
export async function propose(entries, { model = MODEL, log = () => {}, run = runClaude } = {}) {
  const proposals = new Map()
  const ask = async (batch) => {
    const text = `Propose titles for these ${batch.length} entries.\n\n${batch.map((e, i) => describe(i + 1, e)).join('\n\n')}\n`
    const out = await run({ model, system: PROMPT, schema: SCHEMA, text })
    for (const a of out.answers) {
      const e = batch[a.entry - 1]
      if (e && !proposals.has(e.slug)) proposals.set(e.slug, { wiktionary: clean(a.wiktionary), wikipedia: isName(e) ? clean(a.wikipedia) : [] })
    }
    return out.cost
  }
  let { cost, calls } = await inCalls(entries, PER_CALL, ask, { label: 'propose', log })
  const again = entries.filter((e) => !proposals.has(e.slug))
  if (again.length) {
    const second = await inCalls(again, PER_CALL, ask, { label: 'propose, again', log })
    cost += second.cost
    calls += second.calls
  }
  return { proposals, cost, calls }
}
