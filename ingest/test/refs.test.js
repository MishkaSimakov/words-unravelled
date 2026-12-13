// Step 4's reference sources (4-refs/sources/), against a fake MediaWiki API and a fake sitemap:
// what each source links an entry to, what it refuses and what it leaves to the judge; the judge,
// with a fake model; and how the links are written into the entries.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { data as makeData, entry as dataEntry, mention, noRefs } from '../../toolkit/test/fixtures/data.js'
import { describeEntry, judge } from '../4-refs/judge.js'
import { lookupTitles, pageUrl } from '../4-refs/mediawiki.js'
import { withRefs } from '../4-refs/refs.js'
import etymonline from '../4-refs/sources/etymonline.js'
import wikipedia from '../4-refs/sources/wikipedia.js'
import wiktionary from '../4-refs/sources/wiktionary.js'

const entry = (term, fields = {}) => ({
  slug: term.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  term,
  original: null,
  translation: null,
  language: 'English',
  category: 'word',
  ...fields,
})

/**
 * A fake MediaWiki API: `pages` by title ({ categories: [names], disambiguation, description,
 * links: [titles], extract, wikitext, definitions: { language: [texts] } }), `redirects` from
 * title to { to, fragment }. Wikipedia capitalizes the first letter of titles (`capitalize`);
 * Wiktionary doesn't. Requests are counted in `requests`.
 */
function fakeWiki({ pages = {}, redirects = {}, capitalize = false }) {
  const fake = async (url) => {
    fake.requests++
    if (url.includes('/rest_v1/page/definition/')) {
      const p = pages[decodeURIComponent(url.split('/').pop()).replace(/_/g, ' ')]
      if (!p?.definitions) throw new Error('404')
      return { en: Object.entries(p.definitions).map(([language, defs]) => ({ language, definitions: defs.map((definition) => ({ definition })) })) }
    }
    const q = new URL(url).searchParams
    if (q.get('action') === 'parse') return { parse: { wikitext: pages[q.get('page')]?.wikitext ?? '' } }
    const prop = q.get('prop')
    const titles = q.get('titles').split('|')
    if (prop === 'links') return { query: { pages: [{ title: titles[0], links: (pages[titles[0]]?.links ?? []).map((title) => ({ title })) }] } }
    if (prop === 'extracts') return { query: { pages: titles.map((title) => ({ title, extract: pages[title]?.extract ?? '' })) } }
    const wanted = q.get('clcategories')?.split('|')
    const out = { normalized: [], redirects: [], pages: [] }
    for (const asked of titles) {
      const name = capitalize ? asked[0].toUpperCase() + asked.slice(1) : asked
      if (name !== asked) out.normalized.push({ from: asked, to: name })
      const r = redirects[name]
      if (r) out.redirects.push({ from: name, to: r.to, ...(r.fragment ? { tofragment: r.fragment } : {}) })
      const title = r?.to ?? name
      const p = pages[title]
      if (!p) {
        out.pages.push({ title, missing: true })
        continue
      }
      const cats = (p.categories ?? []).map((c) => `Category:${c}`).filter((c) => !wanted || wanted.includes(c))
      out.pages.push({
        title,
        ...(cats.length ? { categories: cats.map((c) => ({ ns: 14, title: c })) } : {}),
        ...(p.disambiguation ? { pageprops: { disambiguation: '' } } : {}),
        ...(p.description ? { description: p.description } : {}),
      })
    }
    return { batchcomplete: true, query: out }
  }
  fake.requests = 0
  return fake
}

const resolve = async (source, ctx, ...entries) => source.resolve(entries, ctx)

describe('lookupTitles', () => {
  test('follows normalization and redirects, and joins continued lists', async () => {
    const answers = [
      {
        continue: { clcontinue: 'x', continue: '||' },
        query: {
          normalized: [{ from: 'onions', to: 'Onions' }],
          redirects: [{ from: 'Onions', to: 'Onion', tofragment: 'Etymology' }],
          pages: [{ title: 'Onion', categories: [{ title: 'Category:A' }] }, { title: 'Nothing', missing: true }],
        },
      },
      { batchcomplete: true, query: { pages: [{ title: 'Onion', categories: [{ title: 'Category:B' }] }, { title: 'Nothing', missing: true }] } },
    ]
    const asked = []
    const getJson = async (url) => (asked.push(new URL(url).searchParams), answers.shift())
    const hits = await lookupTitles(getJson, 'https://wiki.test/api.php', ['onions', 'Nothing', 'a|b'], { prop: 'categories' })
    assert.equal(asked.length, 2)
    assert.equal(asked[1].get('clcontinue'), 'x')
    assert.deepEqual(asked[0].get('titles'), 'onions|Nothing')
    const onion = hits.get('onions')
    assert.equal(onion.title, 'Onion')
    assert.equal(onion.redirect, true)
    assert.equal(onion.fragment, 'Etymology')
    assert.deepEqual(onion.page.categories.map((c) => c.title), ['Category:A', 'Category:B'])
    assert.equal(hits.get('Nothing').page, null)
    assert.equal(hits.get('a|b').page, null, 'a title with | is never asked for')
  })

  test('asks for 50 titles at a time', async () => {
    const wiki = fakeWiki({})
    await lookupTitles(wiki, 'https://wiki.test/api.php', Array.from({ length: 120 }, (_, i) => `t${i}`), {})
    assert.equal(wiki.requests, 3)
  })

  test('pageUrl keeps letters readable and encodes what would break the address', () => {
    assert.equal(pageUrl('https://w.test/wiki/', 'сорока на хвосте', 'Russian'), 'https://w.test/wiki/сорока_на_хвосте#Russian')
    assert.equal(pageUrl('https://w.test/wiki/', 'what? 100%', 'Old English'), 'https://w.test/wiki/what%3F_100%25#Old_English')
  })
})

describe('wiktionary', () => {
  const ctx = {
    getJson: fakeWiki({
      pages: {
        corpus: { categories: ['English lemmas', 'Latin lemmas'] },
        Gift: { categories: ['German lemmas'] },
        gift: { categories: ['English lemmas'] },
        'whole nine yards': { categories: ['English lemmas'] },
        'Balaenoptera musculus': { categories: ['Translingual lemmas', 'Translingual proper nouns'] },
        fat: { categories: ['English lemmas', 'Translingual symbols', 'Translingual proper nouns'] },
        λόγος: { categories: ['Ancient Greek lemmas'] },
        wif: { categories: ['Old English lemmas'] },
        sushi: { categories: ['English lemmas', 'Japanese non-lemma forms', 'Japanese romanizations'], wikitext: '==English==\n...\n==Japanese==\n{{ja-romanization of|すし}}' },
        Simpsons: { categories: ['English lemmas'] },
        Cairo: { categories: ['English lemmas'], definitions: { English: ['The <b>capital</b> of Egypt.'], French: ['Cairo'] } },
      },
    }),
  }

  test('links the section of the entry language', async () => {
    const r = await resolve(wiktionary, ctx, entry('corpus', { language: 'Latin', original: 'corpus' }), entry('gift'))
    assert.equal(r.get('corpus').url, 'https://en.wiktionary.org/wiki/corpus#Latin')
    assert.equal(r.get('gift').url, 'https://en.wiktionary.org/wiki/gift#English')
  })

  test('looks up a foreign entry by its original form first, without macrons where Wiktionary leaves them out', async () => {
    const r = await resolve(
      wiktionary,
      ctx,
      entry('poison', { slug: 'gift-german', language: 'German', original: 'Gift' }),
      entry('word', { language: 'Greek', original: 'λόγος' }),
      entry('wife', { slug: 'wif', language: 'Old English', original: 'wīf' }),
    )
    assert.equal(r.get('gift-german').url, 'https://en.wiktionary.org/wiki/Gift#German')
    assert.match(r.get('gift-german').why, /original form/)
    assert.equal(r.get('word').url, 'https://en.wiktionary.org/wiki/λόγος#Ancient_Greek', 'Greek also means Ancient Greek')
    assert.equal(r.get('wif').url, 'https://en.wiktionary.org/wiki/wif#Old_English')
  })

  test('a page without the language section is no match', async () => {
    const r = await resolve(wiktionary, ctx, entry('corpus', { slug: 'corpus-fr', language: 'French' }))
    assert.equal(r.get('corpus-fr').url, null)
    assert.match(r.get('corpus-fr').why, /no French section/)
  })

  test('Translingual counts for scientific names only, not for symbols or other languages', async () => {
    const r = await resolve(wiktionary, ctx, entry('Balaenoptera musculus', { language: 'Latin' }), entry('fat', { slug: 'fat-cantonese', language: 'Cantonese' }))
    assert.equal(r.get('balaenoptera-musculus').url, 'https://en.wiktionary.org/wiki/Balaenoptera_musculus#Translingual')
    assert.equal(r.get('fat-cantonese').url, null)
  })

  test("drops a leading article from an expression, not from a name", async () => {
    const r = await resolve(wiktionary, ctx, entry('the whole nine yards', { category: 'expression' }), entry('The Simpsons', { category: 'name', language: null }))
    assert.equal(r.get('the-whole-nine-yards').url, 'https://en.wiktionary.org/wiki/whole_nine_yards#English')
    assert.equal(r.get('the-simpsons').url, null)
  })

  test('follows a Japanese romanization to its kana page', async () => {
    const r = await resolve(wiktionary, ctx, entry('sushi', { language: 'Japanese', original: 'sushi' }))
    assert.equal(r.get('sushi').url, 'https://en.wiktionary.org/wiki/すし#Japanese')
    assert.match(r.get('sushi').why, /a romanization of "すし"/)
  })

  test("leaves a name's page to the judge, with its section's definitions", async () => {
    const r = (await resolve(wiktionary, ctx, entry('Cairo', { category: 'name', language: null }))).get('cairo')
    assert.equal(r.url, 'https://en.wiktionary.org/wiki/Cairo#English')
    assert.deepEqual(r.check.options, [{ label: 'Wiktionary "Cairo", English section, its senses: (a) The capital of Egypt.', url: r.url }])
  })
})

describe('wikipedia', () => {
  const ctx = {
    getJson: fakeWiki({
      capitalize: true,
      pages: {
        'Charles Talbut Onions': { description: 'English grammarian and lexicographer', extract: 'Charles Talbut Onions was an English grammarian.' },
        'Thomas Young': { disambiguation: true, links: ['Bird', 'Thomas Young (scientist)', 'Thomas Young (priest)', 'Young (surname)'] },
        'Thomas Young (scientist)': { description: 'British polymath (1773–1829)', extract: 'Thomas Young was a British polymath.' },
        'Thomas Young (priest)': { description: 'English priest', extract: 'Thomas Young was a priest.' },
        'Young (surname)': { disambiguation: true },
        Bird: { description: 'Class of animals', extract: 'Birds are animals.' },
        Phoenix: { disambiguation: true },
        'Phoenix (city)': { description: 'A city', extract: 'Phoenix is a city.' },
        Gobbledygook: { description: 'Soft redirect to Wiktionary' },
      },
      redirects: { 'C. T. Onions': { to: 'Charles Talbut Onions' } },
    }),
  }

  test('looks up names only', async () => {
    const r = await resolve(wikipedia, ctx, entry('pillow'), entry('humble pie', { category: 'expression' }), entry('Akkadian', { category: 'about-language' }))
    for (const slug of ['pillow', 'humble-pie', 'akkadian']) {
      assert.equal(r.get(slug).url, null)
      assert.match(r.get(slug).why, /for names only/)
      assert.equal(r.get(slug).check, undefined)
    }
  })

  test("a name links its article, also through a redirect, and the judge checks it's about the name", async () => {
    const r = (await resolve(wikipedia, ctx, entry('C. T. Onions', { category: 'name', language: null }))).get('c-t-onions')
    assert.equal(r.url, 'https://en.wikipedia.org/wiki/Charles_Talbut_Onions')
    assert.match(r.why, /redirected from "C. T. Onions"/)
    assert.deepEqual(r.check.options, [
      { label: 'Wikipedia "Charles Talbut Onions" (English grammarian and lexicographer): Charles Talbut Onions was an English grammarian.', url: r.url },
    ])
  })

  test('a disambiguation page gives the judge its articles, those that share a word with the name first', async () => {
    const r = (await resolve(wikipedia, ctx, entry('Thomas Young', { category: 'name', language: null }))).get('thomas-young')
    assert.equal(r.url, null)
    assert.match(r.why, /disambiguation/)
    assert.deepEqual(r.check.options.map((o) => o.url), [
      'https://en.wikipedia.org/wiki/Thomas_Young_(scientist)',
      'https://en.wikipedia.org/wiki/Thomas_Young_(priest)',
      'https://en.wikipedia.org/wiki/Bird',
    ])
  })

  test('tries the gloss first; a soft redirect to Wiktionary is no article', async () => {
    const r = await resolve(wikipedia, ctx, entry('Phoenix', { slug: 'phoenix-city', gloss: 'city', category: 'name' }), entry('Gobbledygook', { category: 'name' }))
    assert.equal(r.get('phoenix-city').url, 'https://en.wikipedia.org/wiki/Phoenix_(city)')
    assert.equal(r.get('gobbledygook').url, null)
    assert.match(r.get('gobbledygook').why, /soft redirect/)
  })
})

describe('etymonline', () => {
  const xml = ['meal', 'humble%20pie', 'turkey', 'Turkey', 'humiliate', 'eavesdrop', 'hamlet', 'Yankee%20Doodle', 'high-five', 'cafe']
    .map((w) => `<url><loc>https://www.etymonline.com/word/${w}</loc></url>`)
    .join('')
  const words = Array.from({ length: 1000 }, (_, i) => `<loc>https://www.etymonline.com/word/w${i}</loc>`).join('')

  test('matches the sitemap, by base form and spelling for words, by exact case for names, English entries only', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'refs-'))
    let downloads = 0
    const ctx = { getText: async () => (downloads++, xml + words), cacheDir }
    try {
      const r = await resolve(
        etymonline,
        ctx,
        entry('humble pie', { category: 'expression' }),
        entry('Meal'),
        entry('turkey'),
        entry('humiliated'),
        entry('eavesdropping'),
        entry('high five', { category: 'expression' }),
        entry('café'),
        entry('Hamlet', { category: 'name', language: null }),
        entry('Yankee Doodle', { category: 'name', language: null }),
        entry('Gift', { language: 'German' }),
      )
      assert.equal(r.get('humble-pie').url, 'https://www.etymonline.com/word/humble%20pie')
      assert.equal(r.get('meal').url, 'https://www.etymonline.com/word/meal', 'a word in another case')
      assert.equal(r.get('turkey').url, 'https://www.etymonline.com/word/turkey')
      assert.equal(r.get('humiliated').url, 'https://www.etymonline.com/word/humiliate')
      assert.equal(r.get('eavesdropping').url, 'https://www.etymonline.com/word/eavesdrop')
      assert.match(r.get('eavesdropping').why, /base form/)
      assert.equal(r.get('high-five').url, 'https://www.etymonline.com/word/high-five')
      assert.equal(r.get('caf-').url, 'https://www.etymonline.com/word/cafe')
      assert.equal(r.get('hamlet').url, null, "a name doesn't match the common word's page")
      const yankee = r.get('yankee-doodle')
      assert.equal(yankee.url, 'https://www.etymonline.com/word/Yankee%20Doodle')
      assert.deepEqual(yankee.check.options.map((o) => o.url), [yankee.url], 'a name goes to the judge')
      assert.equal(r.get('gift').url, null)
      assert.match(r.get('gift').why, /German/)
      await resolve(etymonline, ctx, entry('meal'))
      assert.equal(downloads, 1, 'the sitemap is downloaded once and kept')
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})

describe('judge', () => {
  const cairo = dataEntry('Cairo', { language: null, category: 'name' }, mention('ep-a', 10, 'A typeface, unlike [[see:Helvetica]].'))
  const styx = dataEntry('Styx', { language: null, category: 'name' }, mention('ep-a', 20, 'The band.'))
  const options = (...urls) => urls.map((url, i) => ({ label: `option ${i + 1}`, url }))
  const items = [
    { entry: cairo, source: 'wikipedia', options: options('https://en.wikipedia.org/wiki/Cairo', 'https://en.wikipedia.org/wiki/Cairo_(typeface)') },
    { entry: cairo, source: 'wiktionary', options: options('https://en.wiktionary.org/wiki/Cairo#English') },
    { entry: styx, source: 'etymonline', options: options('https://www.etymonline.com/word/Styx') },
  ]

  test("describes an entry with its notes as plain text and each source's numbered options", () => {
    assert.equal(
      describeEntry(1, cairo, items.slice(0, 2)),
      ['Entry 1: "Cairo" (name)', 'Notes:', '- A typeface, unlike Helvetica.', 'Sources:', '  wikipedia:', '    1. option 1', '    2. option 2', '  wiktionary:', '    1. option 1'].join('\n'),
    )
  })

  test("keeps the model's picks, and drops answers that name no option", async () => {
    const answers = [
      { entry: 1, source: 'wikipedia', pick: 2, reason: 'the typeface' },
      { entry: 1, source: 'wiktionary', pick: 0, reason: 'the city' },
      { entry: 2, source: 'etymonline', pick: 3, reason: 'out of range' },
      { entry: 3, source: 'wikipedia', pick: 1, reason: 'no such entry' },
    ]
    const asked = []
    const r = await judge(items, { run: async ({ model, text }) => (asked.push({ model, text }), { answers, cost: 0.02 }) })
    assert.equal(asked.length, 1)
    assert.equal(asked[0].model, 'claude-haiku-5-5')
    assert.match(asked[0].text, /^Entry 1: "Cairo"[\s\S]*\n\nEntry 2: "Styx"/)
    assert.deepEqual(Object.fromEntries(r.picks), { 'cairo|wikipedia': { pick: 2, reason: 'the typeface' }, 'cairo|wiktionary': { pick: 0, reason: 'the city' } })
    assert.deepEqual([r.cost, r.calls, r.failed], [0.02, 1, 0])
  })

  test('a failed call leaves its entries out', async () => {
    const r = await judge(items, { run: async () => { throw new Error('claude exited with 1') } })
    assert.equal(r.picks.size, 0)
    assert.equal(r.failed, 1)
  })
})

describe('withRefs', () => {
  test("sets the links found, in the sources' order, before the mentions; keeps the other sources and entries", () => {
    const data = makeData([
      dataEntry('Cairo', { language: null, category: 'name', refs: { wikipedia: 'https://en.wikipedia.org/wiki/Cairo_(typeface)' } }, mention('ep-a', 10, 'A typeface.')),
      dataEntry('Styx', { language: null, category: 'name' }, mention('ep-a', 20, 'The band.')),
    ])
    const found = new Map([['cairo', { etymonline: { url: null, why: 'no page' }, wiktionary: { url: 'https://en.wiktionary.org/wiki/Cairo#English', why: 'page' } }]])
    const after = withRefs(data, found)
    const cairo = after.entries.find((e) => e.slug === 'cairo')
    assert.deepEqual(Object.keys(cairo).slice(-2), ['refs', 'mentions'])
    assert.deepEqual(cairo.refs, { wiktionary: 'https://en.wiktionary.org/wiki/Cairo#English', wikipedia: 'https://en.wikipedia.org/wiki/Cairo_(typeface)', etymonline: null })
    assert.deepEqual(after.entries.find((e) => e.slug === 'styx').refs, noRefs())
  })
})
