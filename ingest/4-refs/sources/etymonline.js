// Etymonline (the Online Etymology Dictionary): the page of an English entry's term.
//
// Etymonline answers scripts and automated browsers with a Cloudflare check they don't pass, so
// its pages can't be opened. Its sitemap can: it lists the address of every word page, one per
// word whatever its case (a page holds every case: /word/china has China and china). A term has
// a page if the sitemap lists it.
//
// A word may match in another case, with its accents left out (café -> cafe), hyphenated, spaced
// or joined (high five -> high-five), or by its base form (eavesdropping -> eavesdrop). A name
// matches only exactly, since its lower-case page is usually about the common word (Hamlet,
// hamlet); and a name's page may be about what it is named after (Styx the river, for Styx the
// band), so name links are left for the judge (../judge.js). Etymonline is a dictionary of
// English: only English entries, and names without a language, are looked up (the German
// "Gift" is not the English "gift").

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { asTitle, withoutAccents } from '../terms.js'

const SITEMAP = 'https://www.etymonline.com/sitemap.xml'
const PAGE = /<loc>(https:\/\/www\.etymonline\.com\/word\/([^<]+))<\/loc>/g
const MAX_AGE = 7 * 24 * 3600 * 1000

/** The word pages the sitemap lists: Map from the word to its page's address. */
export function parseSitemap(xml) {
  const pages = new Map()
  for (const [, url, word] of xml.matchAll(PAGE)) {
    try {
      pages.set(decodeURIComponent(word), url)
    } catch {} // an address that isn't valid percent-encoding: not a word we could match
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

// Plural, past and -ing forms, and what they come from.
const BASE_FORMS = [
  [/ies$/, 'y'],
  [/([^s])s$/, '$1'],
  [/es$/, ''],
  [/ied$/, 'y'],
  [/ed$/, 'e'],
  [/ed$/, ''],
  [/(.)\1ed$/, '$1'],
  [/ing$/, 'e'],
  [/ing$/, ''],
  [/(.)\1ing$/, '$1'],
]

/** Other spellings a word may be filed under, in order; a word part keeps its hyphen (-by is not by). */
function variants(term, category) {
  const lower = term.toLowerCase()
  const out = [lower, term[0].toUpperCase() + term.slice(1), withoutAccents(term), withoutAccents(lower)]
  if (category !== 'word-part' && /[ -]/.test(term)) out.push(lower.replace(/ /g, '-'), lower.replace(/-/g, ' '), lower.replace(/[ -]/g, ''))
  return out
}

export function lookup(pages, entry) {
  if (entry.language && entry.language !== 'English') return { url: null, why: `not looked up: Etymonline has English words, this is ${entry.language}` }
  const term = asTitle(entry.term)
  if (pages.has(term)) {
    const r = { url: pages.get(term), why: `page "${term}"` }
    return entry.category === 'name' ? { ...r, check: { options: [{ label: `Etymonline's etymology of the word "${term}"`, url: r.url }] } } : r
  }
  if (entry.category === 'name') return { url: null, why: `no page "${term}"` }
  for (const word of variants(term, entry.category)) {
    if (word !== term && pages.has(word)) return { url: pages.get(word), why: `page "${word}" (spelt so)` }
  }
  if (entry.category === 'word' && !term.includes(' ')) {
    const base = BASE_FORMS.map(([end, to]) => term.toLowerCase().replace(end, to)).find((b) => b !== term.toLowerCase() && pages.has(b))
    if (base) return { url: pages.get(base), why: `page "${base}" (the base form)` }
  }
  return { url: null, why: `no page "${term}"` }
}

export default {
  id: 'etymonline',

  async resolve(entries, ctx) {
    const pages = parseSitemap(await sitemap(ctx))
    if (pages.size < 1000) throw new Error(`the Etymonline sitemap lists only ${pages.size} word pages: has its format changed?`)
    return new Map(entries.map((e) => [e.slug, lookup(pages, e)]))
  },
}
