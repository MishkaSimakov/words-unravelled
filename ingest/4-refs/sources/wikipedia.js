// Wikipedia: for names only (people, places, works, brands…), the article about that very thing.
// Articles about words and expressions are too often about something else of the same name.
//
// The article of the entry's title, also through a redirect (C. T. Onions -> Charles Talbut
// Onions), is a candidate; a disambiguation page (Thomas Young) gives its links as candidates. A
// title often names something else than the entry (Neptune the planet, for Neptune the god; a
// redirect from Dancer to Dance), so every candidate goes to the judge (../judge.js) with the
// article's description and first sentences. A soft redirect to Wiktionary is no article.

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { asTitle } from '../terms.js'

const API = 'https://en.wikipedia.org/w/api.php'
const WIKI = 'https://en.wikipedia.org/wiki/'
// The most articles of a disambiguation page the judge chooses from.
const MAX_OPTIONS = 25

/** The titles to try, in order: with the gloss first, as Wikipedia disambiguates (Phoenix (city)). */
export function candidates(entry) {
  const term = asTitle(entry.term)
  return entry.gloss ? [`${term} (${asTitle(entry.gloss)})`, term] : [term]
}

const isDisambiguation = (page) => Boolean(page.pageprops && 'disambiguation' in page.pageprops)
const isSoftRedirect = (page) => /soft redirect/i.test(page.description ?? '')

export default {
  id: 'wikipedia',

  async resolve(entries, { getJson }) {
    const result = new Map()
    const names = entries.filter((e) => e.category === 'name')
    for (const e of entries) if (e.category !== 'name') result.set(e.slug, { url: null, why: 'not looked up: Wikipedia links are for names only' })
    const props = { prop: 'pageprops|description', ppprop: 'disambiguation' }
    const hits = await lookupTitles(getJson, API, names.flatMap(candidates), props)

    const found = new Map(names.map((e) => [e.slug, decide(e, hits)]))
    // The links of the disambiguation pages, and then what every candidate article is about.
    for (const r of found.values()) if (r.disambiguation) r.titles = await disambiguationLinks(getJson, r.disambiguation, r.term)
    const titles = [...found.values()].flatMap((r) => r.titles ?? [])
    const about = await describe(getJson, titles)
    for (const e of names) {
      const r = found.get(e.slug)
      const options = (r.titles ?? [])
        .map((t) => about.get(t))
        .filter((a) => a && !isDisambiguation(a.page) && !isSoftRedirect(a.page))
        .slice(0, MAX_OPTIONS)
        .map((a) => ({ label: `Wikipedia "${a.title}"${a.page.description ? ` (${a.page.description})` : ''}: ${a.extract}`.slice(0, 400), url: pageUrl(WIKI, a.title, a.fragment) }))
      if (!options.length) result.set(e.slug, { url: null, why: r.why })
      else if (r.disambiguation) result.set(e.slug, { url: null, why: r.why, check: { options } })
      else result.set(e.slug, { url: options[0].url, why: r.why, check: { options } })
    }
    return result
  },
}

// The article, or the disambiguation page, of the first title that has one.
function decide(entry, hits) {
  const tried = []
  for (const asked of candidates(entry)) {
    const hit = hits.get(asked)
    if (!hit?.page) {
      tried.push(`"${asked}": no article`)
      continue
    }
    if (isSoftRedirect(hit.page)) {
      tried.push(`"${hit.title}": a soft redirect to Wiktionary`)
      continue
    }
    if (isDisambiguation(hit.page)) return { why: `"${hit.title}" is a disambiguation page`, disambiguation: hit.title, term: asTitle(entry.term) }
    const via = hit.redirect ? `, redirected from "${asked}"` : ''
    return { why: `article "${hit.title}"${via}`, titles: [hit.title] }
  }
  return { why: tried.join('; ') }
}

// The articles a disambiguation page links to, those that share a word with the term first.
async function disambiguationLinks(getJson, title, term) {
  const res = await getJson(`${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', titles: title, prop: 'links', plnamespace: '0', pllimit: 'max', redirects: '1' })}`)
  const links = (res.query?.pages?.[0]?.links ?? []).map((l) => l.title)
  const words = term.toLowerCase().split(/\W+/).filter((w) => w.length > 1)
  const shares = (t) => words.some((w) => t.toLowerCase().includes(w))
  return [...links.filter(shares), ...links.filter((t) => !shares(t))].slice(0, MAX_OPTIONS * 2)
}

// Each title's article (after redirects): Map from title to { title, fragment, page, extract }.
async function describe(getJson, titles) {
  const out = new Map()
  if (!titles.length) return out
  const hits = await lookupTitles(getJson, API, titles, { prop: 'pageprops|description', ppprop: 'disambiguation' })
  // The first sentences, 20 articles a request (the most the API gives).
  const pages = [...new Set([...hits.values()].filter((h) => h.page).map((h) => h.title))]
  const extracts = new Map()
  for (let i = 0; i < pages.length; i += 20) {
    const batch = pages.slice(i, i + 20)
    const res = await getJson(`${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', titles: batch.join('|'), prop: 'extracts', exintro: '1', explaintext: '1', exsentences: '2', exlimit: '20' })}`)
    for (const p of res.query?.pages ?? []) extracts.set(p.title, (p.extract ?? '').replace(/\s+/g, ' ').trim())
  }
  for (const [asked, hit] of hits) if (hit.page) out.set(asked, { title: hit.title, fragment: hit.fragment, page: hit.page, extract: extracts.get(hit.title) ?? '' })
  return out
}
