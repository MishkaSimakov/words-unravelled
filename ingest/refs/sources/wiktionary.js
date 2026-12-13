// Wiktionary: the page of the entry's term (or original form) that has a section for the entry's
// language, linked at that section. A page without that section is about another language's
// word of the same spelling, so it doesn't count.
//
// Which sections a page has comes from its categories: every language section puts the page in
// "<Language> lemmas" or "<Language> non-lemma forms".

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { asTitle } from '../terms.js'

const API = 'https://en.wiktionary.org/w/api.php'
const WIKI = 'https://en.wiktionary.org/wiki/'

// Wiktionary's names for the languages it names differently from the data, or splits.
const LANGUAGES = {
  Greek: ['Greek', 'Ancient Greek'],
  Norwegian: ['Norwegian Bokmål', 'Norwegian Nynorsk', 'Norwegian'],
  Nahuatl: ['Classical Nahuatl', 'Nahuatl'],
  'Anglo-French': ['Anglo-Norman'],
  Cantonese: ['Cantonese', 'Chinese'],
  Celtic: [],
}

/** The sections that count for an entry, in order of preference. */
export function sections(entry) {
  const own = entry.language ? (LANGUAGES[entry.language] ?? [entry.language]) : ['English']
  // Translingual: scientific names (Balaenoptera musculus), symbols.
  return [...own, 'Translingual']
}

/** The titles to try, in order: an English entry by its term, a foreign one by its original form first. */
export function candidates(entry) {
  const term = asTitle(entry.term)
  const original = entry.original ? asTitle(entry.original) : null
  const foreign = entry.language && entry.language !== 'English'
  const out = foreign && original ? [original, term] : [term, original]
  // A capital that is only there because of how the entry was written down: Wiktionary titles
  // are case-sensitive, and only names keep their capital.
  if (entry.category !== 'name' && /^\p{Lu}\p{Ll}/u.test(term)) out.push(term[0].toLowerCase() + term.slice(1))
  // Last, without a leading particle or article, which Wiktionary often leaves out of the title
  // ("the whole nine yards" is filed under "whole nine yards").
  const bare = term.replace(/^(to|a|an|the) /i, '')
  if (bare !== term) out.push(bare)
  return [...new Set(out.filter(Boolean))]
}

export default {
  id: 'wiktionary',
  name: 'Wiktionary',

  async resolve(entries, { getJson }) {
    const result = new Map()
    // One lookup per set of sections, so each request asks only for the categories it needs.
    const groups = Map.groupBy(entries, (e) => sections(e).join('|'))
    for (const [key, group] of groups) {
      const langs = key.split('|')
      const cats = langs.flatMap((l) => [`Category:${l} lemmas`, `Category:${l} non-lemma forms`])
      const hits = await lookupTitles(getJson, API, group.flatMap(candidates), { prop: 'categories', cllimit: 'max', clcategories: cats.join('|') })
      for (const entry of group) result.set(entry.slug, decide(entry, langs, hits))
    }
    return result
  },
}

function decide(entry, langs, hits) {
  const tried = []
  for (const title of candidates(entry)) {
    const hit = hits.get(title)
    if (!hit?.page) {
      tried.push(`"${title}": no page`)
      continue
    }
    const has = new Set((hit.page.categories ?? []).map((c) => c.title.replace(/^Category:| (lemmas|non-lemma forms)$/g, '')))
    const lang = langs.find((l) => has.has(l))
    if (!lang) {
      tried.push(`"${hit.title}": no ${langs.join('/')} section`)
      continue
    }
    const how = [title === asTitle(entry.term) ? 'term' : title === asTitle(entry.original ?? '') ? 'original form' : `variant "${title}"`]
    if (hit.redirect) how.push(`redirected to "${hit.title}"`)
    return { url: pageUrl(WIKI, hit.title, lang), why: `${lang} section of "${hit.title}" (${how.join(', ')})` }
  }
  return { url: null, why: tried.join('; ') || 'nothing to look up' }
}
