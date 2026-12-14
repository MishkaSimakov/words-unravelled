// Step 4's reference links (4-refs/): the sources' candidates against a fake MediaWiki API and a
// fake sitemap, the proposer and the judge with a fake model, the whole lookup, and how the links
// are written into the entries.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { data as makeData, entry as dataEntry, mention, noRefs } from '../../toolkit/test/fixtures/data.js'
import { describeEntry, judge, shuffler } from '../4-refs/judge.js'
import { lookupTitles, pageUrl } from '../4-refs/mediawiki.js'
import { propose } from '../4-refs/propose.js'
import { lookUp, withRefs } from '../4-refs/refs.js'
import etymonline from '../4-refs/sources/etymonline.js'
import wikipedia from '../4-refs/sources/wikipedia.js'
import wiktionary, { titles as wiktionaryTitles } from '../4-refs/sources/wiktionary.js'

const entry = (term, fields = {}, note = `About ${term}.`) => dataEntry(term, { language: 'English', category: 'word', ...fields }, mention('ep-a', 10, note))
const name = (term, fields = {}, note) => entry(term, { language: null, category: 'name', ...fields }, note)
const none = new Map()
const same = (list) => list

/**
 * A fake MediaWiki API: `pages` by title ({ wikitext, disambiguation, description, links: [titles],
 * extract }), `redirects` from title to { to, fragment }. Wikipedia capitalizes the first letter
 * of titles (`capitalize`); Wiktionary doesn't. The URLs asked for are kept in `asked`.
 */
function fakeWiki({ pages = {}, redirects = {}, capitalize = false }) {
  const fake = async (url) => {
    fake.asked.push(url)
    const q = new URL(url).searchParams
    const prop = q.get('prop')
    const titles = q.get('titles').split('|')
    if (prop === 'links') return { query: { pages: [{ title: titles[0], links: (pages[titles[0]]?.links ?? []).map((title) => ({ title })) }] } }
    if (prop === 'extracts') return { query: { pages: titles.map((title) => ({ title, extract: pages[title]?.extract ?? '' })) } }
    const out = { normalized: [], redirects: [], pages: [] }
    for (const asked of titles) {
      const title0 = capitalize ? asked[0].toUpperCase() + asked.slice(1) : asked
      if (title0 !== asked) out.normalized.push({ from: asked, to: title0 })
      const r = redirects[title0]
      if (r) out.redirects.push({ from: title0, to: r.to, ...(r.fragment ? { tofragment: r.fragment } : {}) })
      const title = r?.to ?? title0
      const p = pages[title]
      if (!p) {
        out.pages.push({ title, missing: true })
        continue
      }
      out.pages.push({
        title,
        ...(prop === 'revisions' ? { revisions: [{ slots: { main: { content: p.wikitext ?? '' } } }] } : {}),
        ...(p.disambiguation ? { pageprops: { disambiguation: '' } } : {}),
        ...(p.description ? { description: p.description } : {}),
      })
    }
    return { batchcomplete: true, query: out }
  }
  fake.asked = []
  return fake
}

describe('lookupTitles', () => {
  test('follows normalization and redirects, and joins continued lists', async () => {
    const answers = [
      {
        continue: { rvcontinue: 'x', continue: '||' },
        query: {
          normalized: [{ from: 'onions', to: 'Onions' }],
          redirects: [{ from: 'Onions', to: 'Onion', tofragment: 'Etymology' }],
          pages: [{ title: 'Onion', revisions: [{ content: 'a' }] }, { title: 'Nothing', missing: true }],
        },
      },
      { batchcomplete: true, query: { pages: [{ title: 'Onion', revisions: [{ content: 'b' }] }, { title: 'Nothing', missing: true }] } },
    ]
    const asked = []
    const getJson = async (url) => (asked.push(new URL(url).searchParams), answers.shift())
    const hits = await lookupTitles(getJson, 'https://wiki.test/api.php', ['onions', 'Nothing', 'a|b'], { prop: 'revisions' })
    assert.equal(asked.length, 2)
    assert.equal(asked[1].get('rvcontinue'), 'x')
    assert.deepEqual(asked[0].get('titles'), 'onions|Nothing')
    const onion = hits.get('onions')
    assert.equal(onion.title, 'Onion')
    assert.equal(onion.redirect, true)
    assert.equal(onion.fragment, 'Etymology')
    assert.deepEqual(onion.page.revisions.map((r) => r.content), ['a', 'b'])
    assert.equal(hits.get('Nothing').page, null)
    assert.equal(hits.get('a|b').page, null, 'a title with | is never asked for')
  })

  test('asks for 50 titles at a time', async () => {
    const wiki = fakeWiki({})
    await lookupTitles(wiki, 'https://wiki.test/api.php', Array.from({ length: 120 }, (_, i) => `t${i}`), {})
    assert.equal(wiki.asked.length, 3)
  })

  test('pageUrl keeps letters readable and encodes what would break the address', () => {
    assert.equal(pageUrl('https://w.test/wiki/', 'сорока на хвосте', 'Russian'), 'https://w.test/wiki/сорока_на_хвосте#Russian')
    assert.equal(pageUrl('https://w.test/wiki/', 'what? 100%', 'Old English'), 'https://w.test/wiki/what%3F_100%25#Old_English')
  })
})

describe('wiktionary', () => {
  test('tries the term, the original form and their simple variants, then the proposed titles', () => {
    const t = wiktionaryTitles(entry('The Whole Nine-Yards'), ['nine yards', 'Whole Nine-Yards'])
    assert.equal(t.get('The Whole Nine-Yards'), 'term')
    assert.equal(t.get('Whole Nine-Yards'), 'no-article')
    assert.equal(t.get('The Whole Nine Yards'), 'spacing')
    assert.equal(t.get('the whole nine-yards'), 'lowercase')
    assert.equal(t.get('nine yards'), 'proposed')
    assert.equal(wiktionaryTitles(entry('know your onions', { category: 'expression' })).get("know one's onions"), "one's")
    assert.equal(wiktionaryTitles(entry('eavesdropping')).get('eavesdrop'), 'stem')
    assert.equal(wiktionaryTitles(entry('wife', { language: 'Old English', original: 'wīf' })).get('wif'), 'no-marks')
    const simpsons = wiktionaryTitles(name('The Simpsons'))
    assert.equal(simpsons.has('Simpsons'), false, 'a name keeps its article')
    assert.equal(simpsons.has('Simpson'), false, 'and has no stems')
  })

  const wiki = () =>
    fakeWiki({
      pages: {
        Cairo: { wikitext: '==English==\n===Proper noun===\n# The {{w|capital}} of [[Egypt]].\n==French==\n===Proper noun===\n# Cairo\n' },
        cairo: { wikitext: '==Spanish==\n===Noun===\n# a cairn\n' },
        すし: { wikitext: '==Japanese==\n===Etymology===\nFrom {{inh|ja|ojp|-}}.\n===Noun===\n# [[sushi]]\n' },
      },
      redirects: { 'Al-Qahira': { to: 'Cairo' } },
    })

  test('finds pages with their sections, a page once, reading 50 titles a request', async () => {
    const getJson = wiki()
    const many = Array.from({ length: 30 }, (_, i) => entry(`word${i}`))
    const cairo = name('Cairo', { original: 'Al-Qahira' })
    const found = await wiktionary.find([cairo, entry('sushi', { language: 'Japanese' }), ...many], new Map([['sushi', { wiktionary: ['すし'] }]]), { getJson })
    const pages = found.get('cairo')
    assert.deepEqual(pages.map((p) => [p.title, p.via, p.redirectedFrom]), [['Cairo', 'term', null], ['cairo', 'lowercase', null]])
    assert.deepEqual(pages[0].sections.map((s) => s.url), ['https://en.wiktionary.org/wiki/Cairo#English', 'https://en.wiktionary.org/wiki/Cairo#French'])
    assert.deepEqual(pages[0].sections[0].parts, [{ pos: 'Proper noun', senses: ['The capital of Egypt.'] }])
    assert.deepEqual(found.get('sushi').map((p) => [p.title, p.via]), [['すし', 'proposed']])
    assert.equal(found.get('word0').length, 0)
    assert.ok(getJson.asked.length <= Math.ceil(found.size * 10 / 50) + 1, `${getJson.asked.length} requests`)
    assert.ok(getJson.asked.every((u) => new URL(u).searchParams.get('prop') === 'revisions'))
  })

  test("describes the fitting sections in full and the others by name, numbering every section", async () => {
    const cairo = name('Cairo')
    const found = await wiktionary.find([cairo], none, { getJson: wiki() })
    const { lines, options } = wiktionary.describe(cairo, found.get('cairo'), 0, same)
    assert.deepEqual(lines, [
      'Wiktionary (section languages that fit: English, Translingual):',
      '  Page "Cairo":',
      '    1. Cairo#English',
      '       Proper noun: (1) The capital of Egypt.',
      '    other sections: 2 French',
      '  Page "cairo":',
      '    other sections: 3 Spanish',
    ])
    assert.deepEqual(options.map((o) => o.label), ['Cairo#English', 'Cairo#French', 'cairo#Spanish'])
  })
})

describe('wikipedia', () => {
  const getJson = fakeWiki({
    capitalize: true,
    pages: {
      'Charles Talbut Onions': { description: 'English grammarian', extract: 'Charles Talbut Onions was an English grammarian. He edited the OED.' },
      'Thomas Young': { disambiguation: true, links: ['Bird', 'Thomas Young (scientist)', 'Young (surname)'] },
      'Thomas Young (scientist)': { description: 'British polymath (1773–1829)', extract: 'Thomas Young was a British polymath.' },
      'Young (surname)': { disambiguation: true },
      Bird: { description: 'Class of animals', extract: 'Birds are animals.' },
      'Phoenix (city)': { description: 'A city', extract: 'Phoenix is a city.' },
      Gobbledygook: { description: 'Soft redirect to Wiktionary' },
    },
    redirects: { 'C. T. Onions': { to: 'Charles Talbut Onions' } },
  })
  const find = (entries, proposed = none) => wikipedia.find(entries, proposed, { getJson })

  test('has candidates for names only', async () => {
    const found = await find([entry('pillow'), entry('humble pie', { category: 'expression' })])
    assert.deepEqual([...found.values()], [[], []])
  })

  test("finds a name's article through a redirect, with its description and opening", async () => {
    const [onions] = (await find([name('C. T. Onions')])).get('c-t-onions')
    assert.deepEqual(onions, {
      title: 'Charles Talbut Onions',
      url: 'https://en.wikipedia.org/wiki/Charles_Talbut_Onions',
      via: 'term',
      redirectedFrom: 'C. T. Onions',
      description: 'English grammarian',
      lead: 'Charles Talbut Onions was an English grammarian. He edited the OED.',
    })
  })

  test("gives a disambiguation page's articles instead of it, and no soft redirect", async () => {
    const found = await find([name('Thomas Young'), name('Gobbledygook')])
    assert.deepEqual(found.get('thomas-young').map((a) => [a.title, a.via]), [['Thomas Young (scientist)', 'disambiguation'], ['Bird', 'disambiguation']])
    assert.deepEqual(found.get('gobbledygook'), [])
  })

  test('tries the gloss and the proposed titles', async () => {
    const found = await find([name('Phoenix', { gloss: 'city' }), name('Onions')], new Map([['onions', { wikipedia: ['C. T. Onions'] }]]))
    assert.deepEqual(found.get('phoenix-city').map((a) => [a.title, a.via]), [['Phoenix (city)', 'gloss']])
    assert.deepEqual(found.get('onions').map((a) => [a.title, a.via]), [['Charles Talbut Onions', 'proposed']])
  })

  test('describes the articles that are the term first, with their opening', async () => {
    const young = name('Thomas Young', {}, 'The scientist of light.')
    const { lines, options } = wikipedia.describe(young, (await find([young])).get('thomas-young').reverse(), 1, same)
    assert.deepEqual(lines, ['Wikipedia:', '  1. Thomas Young (scientist) — British polymath (1773–1829): Thomas Young was a British polymath.', '  2. Bird — Class of animals: Birds are animals.'])
    assert.equal(options[0].url, 'https://en.wikipedia.org/wiki/Thomas_Young_(scientist)')
  })
})

describe('etymonline', () => {
  const xml = ['meal', 'humble%20pie', 'turkey', 'Turkey', 'eavesdrop', 'hamlet', 'high-five', 'cafe']
    .map((w) => `<url><loc>https://www.etymonline.com/word/${w}</loc></url>`)
    .join('')
  const filler = Array.from({ length: 1000 }, (_, i) => `<loc>https://www.etymonline.com/word/w${i}</loc>`).join('')

  test('matches the sitemap in any case and without accents, spaced, by stem for words; English entries only', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'refs-'))
    let downloads = 0
    const ctx = { getText: async () => (downloads++, xml + filler), cacheDir }
    try {
      const entries = [entry('Humble pie', { category: 'expression' }), entry('turkey'), entry('eavesdropping'), entry('high five'), entry('café'), name('Hamlet'), entry('Gift', { language: 'German' })]
      const found = await etymonline.find(entries, none, ctx)
      const words = (slug) => found.get(slug).map((c) => `${c.word} (${c.via})`)
      assert.deepEqual(words('humble-pie'), ['humble pie (term)'])
      assert.deepEqual(words('turkey'), ['turkey (term)', 'Turkey (term)'])
      assert.deepEqual(words('eavesdropping'), ['eavesdrop (stem)'])
      assert.deepEqual(words('high-five'), ['high-five (spacing)'])
      assert.deepEqual(words('cafe'), ['cafe (term)'])
      assert.deepEqual(words('hamlet'), ['hamlet (term)'], 'a name is matched in any case, and judged')
      assert.deepEqual(words('gift'), [])
      assert.deepEqual(etymonline.describe(entries[1], found.get('turkey'), 0, same).lines, ['Etymonline (headwords):', '  1. turkey', '  2. Turkey'])
      await etymonline.find([entry('meal')], none, ctx)
      assert.equal(downloads, 1, 'the sitemap is downloaded once and kept')
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})

describe('propose', () => {
  test('asks about the entries with their fields and notes, and keeps up to 3 titles a source', async () => {
    const asked = []
    const run = async ({ model, text }) => {
      asked.push({ model, text })
      return {
        cost: 0.01,
        answers: [
          { entry: 1, wiktionary: ['すし#Japanese', '寿司', '鮨', 'extra'], wikipedia: ['Sushi'] },
          { entry: 2, wiktionary: [], wikipedia: ['Thomas Young (scientist)'] },
        ],
      }
    }
    const r = await propose([entry('sushi', { language: 'Japanese' }), name('Thomas Young')], { run })
    assert.match(asked[0].text, /^Propose titles for these 2 entries\.\n\n### Entry 1\nterm: sushi \| language: Japanese \| category: word\n- About sushi\.\n\n### Entry 2\n/)
    assert.equal(asked[0].model, 'claude-haiku-5-5')
    assert.deepEqual(r.proposals.get('sushi'), { wiktionary: ['すし', '寿司', '鮨'], wikipedia: [] }, 'Wikipedia titles for names only')
    assert.deepEqual(r.proposals.get('thomas-young'), { wiktionary: [], wikipedia: ['Thomas Young (scientist)'] })
    assert.deepEqual([r.cost, r.calls], [0.01, 1])
  })

  test('asks once more for the entries left unanswered, and leaves out those still unanswered', async () => {
    let calls = 0
    const run = async ({ text }) => {
      calls++
      if (calls === 1) throw Object.assign(new Error('claude exited with 1'), { cost: 0.02 })
      return { cost: 0.01, answers: text.includes('term: a') ? [{ entry: 1, wiktionary: ['A'], wikipedia: [] }] : [] }
    }
    const r = await propose([entry('a'), entry('b')], { run })
    assert.equal(calls, 2)
    assert.deepEqual([...r.proposals.keys()], ['a'])
    assert.equal(r.cost, 0.03)
  })
})

describe('judge', () => {
  const opt = (url, label = url) => ({ url, label, via: 'term' })
  const source = (id, options) => ({ id, describe: (e, candidates, level, shuffle) => ({ lines: [`${id}:`, ...shuffle(candidates).map((c, i) => `  ${i + 1}. ${c.label}`)], options: shuffle(candidates) }) })
  const wp = source('wikipedia')
  const wt = source('wiktionary')
  const cairo = name('Cairo', {}, 'A typeface, unlike [[see:Helvetica]].')
  const styx = name('Styx', {}, 'The band.')
  const city = opt('https://en.wikipedia.org/wiki/Cairo', 'Cairo')
  const typeface = opt('https://en.wikipedia.org/wiki/Cairo_(typeface)', 'Cairo (typeface)')
  const jobs = [
    { entry: cairo, found: [{ source: wp, candidates: [city, typeface] }, { source: wt, candidates: [opt('https://en.wiktionary.org/wiki/Cairo#English')] }] },
    { entry: styx, found: [{ source: wp, candidates: [opt('https://en.wikipedia.org/wiki/Styx')] }] },
  ]
  // A fake model that answers from the entries' text: `answer(term, source, labels, call)` gives
  // the pick: an option's label, null for none, a number as it is, undefined for no answer.
  const fakeRun = (answer) => {
    const calls = []
    const run = async ({ text, system, schema }) => {
      calls.push({ text, system, schema })
      const answers = []
      for (const part of text.split('\n\n### ').slice(1)) {
        const n = Number(part.match(/^Entry (\d+)/)[1])
        const term = part.match(/term: ([^|\n]+)/)[1].trim()
        const want = part.match(/Answer for: (.*)/)[1].split(', ')
        for (const s of want) {
          const labels = [...part.split(`${s}:\n`)[1].matchAll(/^ {2}\d+\. (.*)$/gm)].map((m) => m[1])
          const pick = answer(term, s, labels, calls.length)
          if (pick !== undefined) answers.push({ entry: n, source: s, pick: typeof pick === 'number' ? pick : pick === null ? 0 : labels.indexOf(pick) + 1, reason: `r${calls.length}` })
        }
      }
      return { answers, cost: 0.01 }
    }
    return { run, calls }
  }

  test('describes an entry with its fields, notes as plain text and every source', () => {
    const { text, options } = describeEntry(cairo, jobs[0].found, (list) => list)
    assert.equal(text, ['### Entry N', 'term: Cairo | language: none (English) | category: name', 'Notes:', '- A typeface, unlike Helvetica.', 'wikipedia:', '  1. Cairo', '  2. Cairo (typeface)', 'wiktionary:', '  1. https://en.wiktionary.org/wiki/Cairo#English'].join('\n'))
    assert.deepEqual(Object.keys(options), ['wikipedia', 'wiktionary'])
  })

  test('the seeded shuffle is the same for the same seed and key, and differs between seeds', () => {
    const list = Array.from({ length: 20 }, (_, i) => i)
    assert.deepEqual(shuffler(1)(list, 'k'), shuffler(1)(list, 'k'))
    assert.notDeepEqual(shuffler(1)(list, 'k'), shuffler(2)(list, 'k'))
    assert.deepEqual([...shuffler(1)(list, 'k')].sort((a, b) => a - b), list)
  })

  test('keeps a link only when both runs pick the same page', async () => {
    // Cairo: both runs pick the typeface on Wikipedia; on Wiktionary run 1 picks the page, run 2 none.
    const { run, calls } = fakeRun((term, s, labels, call) => (term === 'Cairo' ? (s === 'wikipedia' ? 'Cairo (typeface)' : call === 1 ? labels[0] : null) : null))
    const r = await judge(jobs, { run })
    assert.equal(calls.length, 2, 'one call per run')
    assert.match(calls[0].system, /^You link the entries of an index to reference works\./)
    assert.match(calls[0].text, /^Decide the links for these 2 entries\. .*\n\n### Entry 1\n/)
    assert.match(calls[0].text, /\nAnswer for: wikipedia, wiktionary\n/)
    const cairoRefs = r.decided.get('cairo')
    assert.equal(cairoRefs.wikipedia.url, typeface.url)
    assert.equal(cairoRefs.wikipedia.why, 'Cairo (typeface) (found by term); judge: 1. "Cairo (typeface)", r1; 2. "Cairo (typeface)", r2')
    assert.equal(cairoRefs.wiktionary.url, null)
    assert.match(cairoRefs.wiktionary.why, /^judge: 1\. ".*", r1; 2\. none, r2$/)
    assert.deepEqual(r.decided.get('styx'), { wikipedia: { url: null, why: 'judge: 1. none, r1; 2. none, r2' } })
    assert.deepEqual([r.cost, r.calls], [0.02, 2])
  })

  test('asks once more for answers missing or invalid, and leaves out a link still unanswered', async () => {
    // Styx is never answered; Cairo's Wikipedia answer is out of range in each run's first call.
    const { run, calls } = fakeRun((term, s, labels, call) => (term === 'Styx' ? undefined : s === 'wikipedia' ? (call % 2 === 1 ? 9 : 'Cairo') : labels[0]))
    const r = await judge(jobs, { run })
    assert.equal(calls.length, 4, 'a call and a retry per run')
    assert.match(calls[1].text, /^Decide the links for these 2 entries/)
    assert.match(calls[1].text, /\nAnswer for: wikipedia\n\n### Entry 2\n/, 'the retry asks only for what is missing')
    assert.equal(r.decided.has('styx'), false)
    assert.equal(r.decided.get('cairo').wikipedia.url, city.url)
    assert.ok(r.decided.get('cairo').wiktionary.url)
  })
})

describe('lookUp', () => {
  test('proposes, finds and judges; a source without candidates gets null without a call', async () => {
    const getJson = fakeWiki({ pages: { すし: { wikitext: '==Japanese==\n===Noun===\n# sushi\n' } } })
    const cacheDir = mkdtempSync(join(tmpdir(), 'refs-'))
    const sitemap = ['sushi', ...Array.from({ length: 1000 }, (_, i) => `w${i}`)].map((w) => `<loc>https://www.etymonline.com/word/${w}</loc>`).join('')
    const asked = []
    const run = async ({ text }) => {
      asked.push(text)
      if (text.startsWith('Propose')) return { cost: 0.01, answers: [{ entry: 1, wiktionary: ['すし'], wikipedia: [] }, { entry: 2, wiktionary: [], wikipedia: [] }] }
      const answers = [...text.matchAll(/### Entry (\d+)[\s\S]*?Answer for: (.*)/g)].flatMap(([, n, want]) => want.split(', ').map((source) => ({ entry: Number(n), source, pick: 1, reason: 'fits' })))
      return { cost: 0.01, answers }
    }
    try {
      const entries = [entry('sushi', { language: 'Japanese' }), entry('zzz')]
      const wanted = new Map([['sushi', ['wiktionary', 'wikipedia', 'etymonline']], ['zzz', ['wiktionary', 'wikipedia', 'etymonline']]])
      const r = await lookUp(entries, wanted, { ctx: { getJson, getText: async () => sitemap, cacheDir }, run })
      assert.equal(asked.length, 3, 'propose once, judge twice')
      assert.match(asked[1], /^Decide the links for these 1 entries/)
      const sushi = r.found.get('sushi')
      assert.equal(sushi.wiktionary.url, 'https://en.wiktionary.org/wiki/すし#Japanese')
      assert.match(sushi.wiktionary.why, /^すし#Japanese \(found by proposed\); judge: 1\. "すし#Japanese", fits; 2\./)
      assert.deepEqual(sushi.wikipedia, { url: null, why: 'no candidates' })
      assert.deepEqual(sushi.etymonline, { url: null, why: 'no candidates' }, 'Etymonline is for English entries')
      assert.deepEqual(Object.values(r.found.get('zzz')).map((x) => x.url), [null, null, null])
      assert.deepEqual([r.calls, Number(r.cost.toFixed(2))], [3, 0.03])
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})

describe('withRefs', () => {
  test("sets the links found, in the sources' order, before the mentions; keeps the other sources and entries", () => {
    const data = makeData([
      dataEntry('Cairo', { language: null, category: 'name', refs: { wikipedia: 'https://en.wikipedia.org/wiki/Cairo_(typeface)' } }, mention('ep-a', 10, 'A typeface.')),
      dataEntry('Styx', { language: null, category: 'name' }, mention('ep-a', 20, 'The band.')),
    ])
    const found = new Map([['cairo', { etymonline: { url: null, why: 'no candidates' }, wiktionary: { url: 'https://en.wiktionary.org/wiki/Cairo#English', why: 'judged' } }]])
    const after = withRefs(data, found)
    const cairo = after.entries.find((e) => e.slug === 'cairo')
    assert.deepEqual(Object.keys(cairo).slice(-2), ['refs', 'mentions'])
    assert.deepEqual(cairo.refs, { wiktionary: 'https://en.wiktionary.org/wiki/Cairo#English', wikipedia: 'https://en.wikipedia.org/wiki/Cairo_(typeface)', etymonline: null })
    assert.deepEqual(after.entries.find((e) => e.slug === 'styx').refs, noRefs())
  })
})
