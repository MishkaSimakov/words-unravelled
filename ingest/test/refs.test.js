// The reference sources (refs/sources/), against a fake MediaWiki API and a fake sitemap: what
// each source links an entry to, and what it refuses.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { lookupTitles, pageUrl } from '../refs/mediawiki.js'
import etymonline from '../refs/sources/etymonline.js'
import wikipedia from '../refs/sources/wikipedia.js'
import wiktionary from '../refs/sources/wiktionary.js'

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
 * A fake MediaWiki API: `pages` by title ({ categories: [names], disambiguation, description }),
 * `redirects` from title to { to, fragment }. Wikipedia capitalizes the first letter of titles
 * (`capitalize`); Wiktionary doesn't. Requests are counted in `requests`.
 */
function fakeWiki({ pages = {}, redirects = {}, capitalize = false }) {
  const fake = async (url) => {
    fake.requests++
    const q = new URL(url).searchParams
    const wanted = q.get('clcategories')?.split('|')
    const out = { normalized: [], redirects: [], pages: [] }
    for (const asked of q.get('titles').split('|')) {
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
        'Balaenoptera musculus': { categories: ['Translingual lemmas'] },
        λόγος: { categories: ['Ancient Greek lemmas'] },
      },
    }),
  }

  test('links the section of the entry language', async () => {
    const r = await resolve(wiktionary, ctx, entry('corpus', { language: 'Latin', original: 'corpus' }), entry('gift'))
    assert.equal(r.get('corpus').url, 'https://en.wiktionary.org/wiki/corpus#Latin')
    assert.equal(r.get('gift').url, 'https://en.wiktionary.org/wiki/gift#English')
  })

  test('looks up a foreign entry by its original form first', async () => {
    const r = await resolve(wiktionary, ctx, entry('poison', { slug: 'gift-german', language: 'German', original: 'Gift' }), entry('word', { language: 'Greek', original: 'λόγος' }))
    assert.equal(r.get('gift-german').url, 'https://en.wiktionary.org/wiki/Gift#German')
    assert.match(r.get('gift-german').why, /original form/)
    assert.equal(r.get('word').url, 'https://en.wiktionary.org/wiki/λόγος#Ancient_Greek', 'Greek also means Ancient Greek')
  })

  test('a page without the language section is no match', async () => {
    const r = await resolve(wiktionary, ctx, entry('corpus', { slug: 'corpus-fr', language: 'French' }))
    assert.equal(r.get('corpus-fr').url, null)
    assert.match(r.get('corpus-fr').why, /no French\/Translingual section/)
  })

  test('tries the term without its article, and Translingual for scientific names', async () => {
    const r = await resolve(wiktionary, ctx, entry('the whole nine yards', { category: 'expression' }), entry('Balaenoptera musculus', { language: 'Latin' }))
    assert.equal(r.get('the-whole-nine-yards').url, 'https://en.wiktionary.org/wiki/whole_nine_yards#English')
    assert.equal(r.get('balaenoptera-musculus').url, 'https://en.wiktionary.org/wiki/Balaenoptera_musculus#Translingual')
  })
})

describe('wikipedia', () => {
  const ctx = {
    getJson: fakeWiki({
      capitalize: true,
      pages: {
        'Charles Talbut Onions': { description: 'English grammarian and lexicographer' },
        'Thomas Young': { disambiguation: true },
        Pillow: { description: 'Support of the body at rest' },
        OK: { description: 'English word denoting approval' },
        Verbosity: { description: 'Excessive use of words' },
        'Humble pie': { description: 'English-language idiom' },
        'Phoenix (city)': { description: 'A city' },
        'Akkadian language': { description: 'Extinct East Semitic language' },
      },
      redirects: { 'C. T. Onions': { to: 'Charles Talbut Onions' }, Loquacious: { to: 'Verbosity' }, Akkadian: { to: 'Akkadian language' } },
    }),
  }

  test('a name links its article, also through a redirect', async () => {
    const r = await resolve(wikipedia, ctx, entry('C. T. Onions', { category: 'name', language: null }), entry('Akkadian', { category: 'about-language' }))
    assert.equal(r.get('c-t-onions').url, 'https://en.wikipedia.org/wiki/Charles_Talbut_Onions')
    assert.equal(r.get('akkadian').url, 'https://en.wikipedia.org/wiki/Akkadian_language')
  })

  test('never a disambiguation page', async () => {
    const r = await resolve(wikipedia, ctx, entry('Thomas Young', { category: 'name' }))
    assert.equal(r.get('thomas-young').url, null)
    assert.match(r.get('thomas-young').why, /disambiguation/)
  })

  test('a word only links an article about the word, not through a redirect', async () => {
    const r = await resolve(wikipedia, ctx, entry('pillow'), entry('OK'), entry('loquacious'))
    assert.equal(r.get('pillow').url, null)
    assert.match(r.get('pillow').why, /about the thing/)
    assert.equal(r.get('ok').url, 'https://en.wikipedia.org/wiki/OK')
    assert.equal(r.get('loquacious').url, null)
    assert.match(r.get('loquacious').why, /redirected from "loquacious"/)
  })

  test('an expression links the article of its title; a gloss is tried first', async () => {
    const r = await resolve(wikipedia, ctx, entry('humble pie', { category: 'expression' }), entry('Phoenix', { slug: 'phoenix-city', gloss: 'city', category: 'name' }))
    assert.equal(r.get('humble-pie').url, 'https://en.wikipedia.org/wiki/Humble_pie')
    assert.equal(r.get('phoenix-city').url, 'https://en.wikipedia.org/wiki/Phoenix_(city)')
  })
})

describe('etymonline', () => {
  const xml = ['meal', 'humble%20pie', 'turkey', 'Turkey', 'humiliate', 'Yankee%20Doodle']
    .map((w) => `<url><loc>https://www.etymonline.com/word/${w}</loc></url>`)
    .join('')
  const words = Array.from({ length: 1000 }, (_, i) => `<loc>https://www.etymonline.com/word/w${i}</loc>`).join('')

  test('matches the sitemap, by case for names only, English entries only', async () => {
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
        entry('Hamlet', { category: 'name', language: null }),
        entry('Yankee Doodle', { category: 'name', language: null }),
        entry('humiliated'),
        entry('Gift', { language: 'German' }),
      )
      assert.equal(r.get('humble-pie').url, 'https://www.etymonline.com/word/humble%20pie')
      assert.equal(r.get('meal').url, 'https://www.etymonline.com/word/meal', 'a word in another case')
      assert.equal(r.get('turkey').url, 'https://www.etymonline.com/word/turkey')
      assert.equal(r.get('yankee-doodle').url, 'https://www.etymonline.com/word/Yankee%20Doodle')
      assert.equal(r.get('humiliated').url, null)
      assert.match(r.get('humiliated').why, /base form "humiliate"/)
      assert.equal(r.get('gift').url, null)
      assert.match(r.get('gift').why, /German/)
      await resolve(etymonline, ctx, entry('meal'))
      assert.equal(downloads, 1, 'the sitemap is downloaded once and kept')
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})
