// Wikipedia: names only (people, places, works, brands…); other entries get none, since the
// articles of words and expressions are too often about the thing, not the word. Candidates are
// the articles of the term, of the term with its gloss ("Phoenix (city)"), of the original form,
// of the term without "The", and of the titles the proposer gave, also through a redirect; a
// disambiguation page (also "<term> (disambiguation)") gives its links instead. The judge reads
// each article's description and opening.

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { aboutOf, asTitle, cut, isName, words } from '../terms.js'

const API = 'https://en.wikipedia.org/w/api.php'
const WIKI = 'https://en.wikipedia.org/wiki/'
const PROPS = { prop: 'pageprops|description', ppprop: 'disambiguation' }
// The most links of a disambiguation page that are looked up, and the most articles the judge reads.
const MAX_LINKS = 40
const MAX_SHOWN = 25

/** The titles to try, in order: Map from title to how it was found. */
function titles(entry, proposed = []) {
  const out = new Map()
  const add = (t, via) => t && !out.has(t) && out.set(t, via)
  const term = asTitle(entry.term)
  add(term, 'term')
  if (entry.gloss) add(`${term} (${asTitle(entry.gloss)})`, 'gloss')
  if (entry.original) add(asTitle(entry.original), 'original')
  add(term.replace(/^the /i, ''), 'no-article')
  add(`${term} (disambiguation)`, 'disambiguation-title')
  for (const t of proposed) add(t, 'proposed')
  return out
}

const isDisambiguation = (page) => Boolean(page.pageprops && 'disambiguation' in page.pageprops)
const isSoftRedirect = (page) => /soft redirect/i.test(page.description ?? '') || Boolean(page.pageprops && 'softredirect' in page.pageprops)
const query = (params) => `${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`

// The articles a disambiguation page links to.
async function links(getJson, title) {
  const out = []
  let cont = {}
  for (;;) {
    const res = await getJson(query({ titles: title, prop: 'links', plnamespace: '0', pllimit: 'max', redirects: '1', ...cont }))
    out.push(...(res.query?.pages?.[0]?.links ?? []).map((l) => l.title))
    if (!res.continue) return out
    cont = res.continue
  }
}

// The opening sentences of articles, 20 a request (the most the API gives): Map from title to text.
async function openings(getJson, titles) {
  const out = new Map()
  for (let i = 0; i < titles.length; i += 20) {
    const res = await getJson(query({ titles: titles.slice(i, i + 20).join('|'), prop: 'extracts', exintro: '1', explaintext: '1', exsentences: '3', exlimit: '20' }))
    for (const p of res.query?.pages ?? []) out.set(p.title, (p.extract ?? '').replace(/\s+/g, ' ').trim())
  }
  return out
}

/** The first n sentences, merging pieces under 40 characters (St. Louis). */
function sentences(text, n) {
  const out = []
  for (const piece of text.split(/(?<=[.!?])\s+(?=[\p{Lu}"'(])/u)) {
    if (out.length && out.at(-1).length < 40) out[out.length - 1] += ` ${piece}`
    else out.push(piece)
  }
  return out.slice(0, n).join(' ').trim()
}

const LEVELS = [{ sentences: 2, chars: 260 }, { sentences: 1, chars: 160 }, { sentences: 1, chars: 110 }, { sentences: 1, chars: 80 }, { sentences: 1, chars: 60 }]

export default {
  id: 'wikipedia',

  /** Each name's articles: [{ title, url, via, redirectedFrom, description, lead }]; none for other entries. */
  async find(entries, proposed, { getJson }) {
    const names = entries.filter(isName)
    const tried = new Map(names.map((e) => [e.slug, titles(e, proposed.get(e.slug)?.wikipedia)]))
    const hits = await lookupTitles(getJson, API, [...tried.values()].flatMap((t) => [...t.keys()]), PROPS)
    const found = new Map(entries.map((e) => [e.slug, []]))
    for (const e of names) {
      const term = asTitle(e.term).toLowerCase()
      const shares = (t) => words(term).some((w) => t.toLowerCase().includes(w))
      for (const [asked, via] of tried.get(e.slug)) {
        const hit = hits.get(asked)
        if (!hit?.page) continue
        found.get(e.slug).push({ hit, via, asked })
        if (!isDisambiguation(hit.page)) continue
        // Its links, those that share a word with the term first.
        const all = await links(getJson, hit.title)
        const these = [...all.filter(shares), ...all.filter((t) => !shares(t))].slice(0, MAX_LINKS)
        const linked = await lookupTitles(getJson, API, these, PROPS)
        for (const t of these) if (linked.get(t)?.page) found.get(e.slug).push({ hit: linked.get(t), via: 'disambiguation', asked: t })
      }
    }
    // Disambiguation pages and soft redirects (to Wiktionary) are no articles; each article once.
    for (const [slug, list] of found) {
      const seen = new Set()
      found.set(slug, list.filter(({ hit }) => !isDisambiguation(hit.page) && !isSoftRedirect(hit.page) && !seen.has(hit.title) && seen.add(hit.title)))
    }
    const leads = await openings(getJson, [...new Set([...found.values()].flat().map(({ hit }) => hit.title))])
    return new Map(
      [...found].map(([slug, list]) => [
        slug,
        list.map(({ hit, via, asked }) => ({
          title: hit.title,
          url: pageUrl(WIKI, hit.title, hit.fragment),
          via,
          redirectedFrom: hit.redirect ? asked : null,
          description: hit.page.description ?? null,
          lead: leads.get(hit.title) ?? '',
        })),
      ]),
    )
  },

  /** The judge's text about a name's articles at a level of detail, and its options. */
  describe(entry, articles, level, shuffle) {
    const L = LEVELS[level]
    const name = words([entry.term, entry.gloss].filter(Boolean).join(' '))
    // Titles that are the term itself, maybe qualified ("X (film)", "X, Ohio"), first; then by
    // how many words of the title and description the entry's fields and notes have.
    const base = (t) => words(t.replace(/\s*\(.*\)$/, '').replace(/,.*$/, ''))
    const termWords = words(entry.term)
    const isTerm = (t) => termWords.every((x) => base(t).includes(x)) && base(t).every((x) => name.includes(x))
    const COMMON = ['the', 'and', 'for', 'was', 'his', 'her', 'from', 'with', 'that', 'this']
    const known = new Set([...name, ...words(aboutOf(entry)).filter((x) => x.length >= 3 && !COMMON.includes(x))])
    const score = (a) => (isTerm(a.title) ? 10 : 0) + new Set(words(`${a.title} ${a.description ?? ''}`).filter((x) => known.has(x))).size
    const shown = shuffle([...articles].sort((a, b) => score(b) - score(a)).slice(0, MAX_SHOWN))
    const lines = ['Wikipedia:']
    const options = shown.map((a, i) => {
      const lead = a.lead ? cut(sentences(a.lead, L.sentences), L.chars) : ''
      lines.push(`  ${i + 1}. ${a.title}${a.redirectedFrom ? ` (redirected from "${a.redirectedFrom}")` : ''}${a.description ? ` — ${a.description}` : ''}${lead ? `: ${lead}` : ''}`)
      return { url: a.url, label: a.title, via: a.via }
    })
    return { lines, options }
  },
}
