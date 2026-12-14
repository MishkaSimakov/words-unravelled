// Etymonline (the Online Etymology Dictionary): English entries, and names without a language.
//
// Etymonline answers scripts and automated browsers with a Cloudflare check they don't pass, so
// its pages can't be read. Its sitemap can: it lists the address of every word page, one per word
// whatever its case (a page holds every case: /word/china has China and china). Candidates are
// the sitemap's words that match, in any case and without accents, the term, the term hyphenated,
// spaced or joined, and for words without a leading article and by a guessed lemma
// (eavesdropping -> eavesdrop). The judge reads only the headword.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { asTitle, isEnglish, isName, spacings, stems, withoutAccents, withoutArticle } from '../terms.js'

const SITEMAP = 'https://www.etymonline.com/sitemap.xml'
const PAGE = /<loc>(https:\/\/www\.etymonline\.com\/word\/([^<]+))<\/loc>/g
const MAX_AGE = 7 * 24 * 3600 * 1000

const fold = (text) => withoutAccents(asTitle(text)).toLowerCase()

/** The word pages the sitemap lists: Map from the folded word to [{ word, url }]. */
function parseSitemap(xml) {
  const pages = new Map()
  for (const [, url, encoded] of xml.matchAll(PAGE)) {
    let word
    try {
      word = decodeURIComponent(encoded)
    } catch {
      continue // an address that isn't valid percent-encoding: not a word we could match
    }
    if (!pages.has(fold(word))) pages.set(fold(word), [])
    pages.get(fold(word)).push({ word, url })
  }
  return pages
}

// The sitemap, downloaded at most once a week.
async function sitemap({ getText, cacheDir }) {
  const path = join(cacheDir, 'etymonline-sitemap.xml')
  if (existsSync(path) && Date.now() - statSync(path).mtimeMs < MAX_AGE) return readFileSync(path, 'utf8')
  const xml = await getText(SITEMAP)
  mkdirSync(cacheDir, { recursive: true })
  writeFileSync(path, xml)
  return xml
}

/** An entry's candidate pages: [{ word, url, via }]. */
function candidates(pages, entry) {
  if (!isEnglish(entry)) return []
  const term = asTitle(entry.term)
  const forms = [[term, 'term']]
  if (!isName(entry)) forms.push([withoutArticle(term), 'no-article'])
  for (const [f] of [...forms]) for (const s of spacings(f)) forms.push([s, 'spacing'])
  if (!isName(entry)) for (const [f] of [...forms]) for (const s of stems(f.toLowerCase())) forms.push([s, 'stem'])
  const out = []
  for (const [form, via] of forms) for (const p of pages.get(fold(form)) ?? []) if (!out.some((c) => c.url === p.url)) out.push({ ...p, via })
  return out
}

export default {
  id: 'etymonline',

  async find(entries, proposed, ctx) {
    const pages = parseSitemap(await sitemap(ctx))
    if (pages.size < 1000) throw new Error(`the Etymonline sitemap lists only ${pages.size} word pages: has its format changed?`)
    return new Map(entries.map((e) => [e.slug, candidates(pages, e)]))
  },

  describe(entry, words, level, shuffle) {
    const shown = shuffle(words)
    return { lines: ['Etymonline (headwords):', ...shown.map((c, i) => `  ${i + 1}. ${c.word}`)], options: shown.map((c) => ({ url: c.url, label: c.word, via: c.via })) }
  },
}
