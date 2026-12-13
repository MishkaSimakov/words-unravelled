// Etymonline (the Online Etymology Dictionary): the page of an English entry's term.
//
// Etymonline answers scripts and automated browsers with a Cloudflare check they don't pass, so
// its pages can't be opened. Its sitemap can: it lists the address of every word page. A term
// has a page if the sitemap lists it.
//
// Etymonline files common words in lower case and names with their capital (turkey, Turkey), so
// a word may match in another case, a name only exactly. It is a dictionary of English, so only
// English entries, and names without a language, are looked up: the German "Gift" is not the
// English "gift".

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { asTitle } from '../terms.js'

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

// Plural, past and -ing forms, and what they come from: only for the reason given when there
// is no page, since a base form is a different word.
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

export function lookup(pages, entry) {
  if (entry.language && entry.language !== 'English') return { url: null, why: `not looked up: Etymonline has English words, this is ${entry.language}` }
  const term = asTitle(entry.term)
  if (pages.has(term)) return { url: pages.get(term), why: `page "${term}"` }
  if (entry.category !== 'name') {
    for (const word of [term.toLowerCase(), term[0].toUpperCase() + term.slice(1)]) {
      if (word !== term && pages.has(word)) return { url: pages.get(word), why: `page "${word}" (other case)` }
    }
    const base = BASE_FORMS.map(([end, to]) => term.toLowerCase().replace(end, to)).find((b) => b !== term.toLowerCase() && pages.has(b))
    if (base) return { url: null, why: `no page; the base form "${base}" has one` }
  }
  return { url: null, why: `no page "${term}"` }
}

export default {
  id: 'etymonline',
  name: 'Etymonline',

  async resolve(entries, ctx) {
    const pages = parseSitemap(await sitemap(ctx))
    if (pages.size < 1000) throw new Error(`the Etymonline sitemap lists only ${pages.size} word pages: has its format changed?`)
    return new Map(entries.map((e) => [e.slug, lookup(pages, e)]))
  },
}
