// Wiktionary: the page of the entry's term (or original form) that has a section for the entry's
// language, linked at that section. A page without that section is about another language's
// word of the same spelling, so it doesn't count.
//
// Which sections a page has comes from its categories: every language section puts the page in
// "<Language> lemmas" or "<Language> non-lemma forms". The Translingual section counts only for
// scientific names ("Translingual proper nouns", Balaenoptera musculus), not for symbols and codes
// (fat, the ISO code of Fanti). A Japanese romanization (sushi) is a stub that points to the kana
// spelling; the link goes there.
//
// A name's page is often about something else of the same name (Cairo the city, for Cairo the
// typeface), so name links are left for the judge (../judge.js), with the page's definitions.

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { asTitle, withoutAccents, withoutMacrons } from '../terms.js'

const API = 'https://en.wiktionary.org/w/api.php'
const REST = 'https://en.wiktionary.org/api/rest_v1/page/definition/'
const WIKI = 'https://en.wiktionary.org/wiki/'

// Wiktionary's names for the languages it names differently from the data, or splits.
const LANGUAGES = {
  Greek: ['Greek', 'Ancient Greek'],
  Norwegian: ['Norwegian Bokmål', 'Norwegian Nynorsk', 'Norwegian'],
  Nahuatl: ['Classical Nahuatl', 'Nahuatl'],
  'Anglo-French': ['Anglo-Norman'],
  Chinese: ['Chinese', 'Mandarin'],
  Cantonese: ['Cantonese', 'Chinese'],
  Celtic: [],
}
// Languages whose Wiktionary titles leave out the macrons that the data may write (wīf -> wif).
const NO_MACRONS = ['Latin', 'Old English', 'Middle English', 'Old Norse', 'Old High German', 'Gothic']

const TRANSLINGUAL = 'Translingual'

/** The sections that count for an entry, in order of preference. */
export function sections(entry) {
  const own = entry.language ? (LANGUAGES[entry.language] ?? [entry.language]) : ['English']
  const scientific = [null, 'English', 'Latin'].includes(entry.language)
  return scientific ? [...own, TRANSLINGUAL] : own
}

/**
 * The titles to try, in order: an English entry by its term, a foreign one by its original form
 * first; then spellings Wiktionary may file it under.
 */
export function candidates(entry) {
  const term = asTitle(entry.term)
  const original = entry.original ? asTitle(entry.original) : null
  const foreign = entry.language && entry.language !== 'English'
  const name = entry.category === 'name'
  const out = foreign && original ? [original, term] : [term, original]
  if (NO_MACRONS.includes(entry.language)) out.push(...out.filter(Boolean).map(withoutMacrons))
  // A capital that is only there because of how the entry was written down: Wiktionary titles
  // are case-sensitive, and only names keep their capital.
  if (!name && /^\p{Lu}\p{Ll}/u.test(term)) out.push(term[0].toLowerCase() + term.slice(1))
  if (!foreign && !name) {
    // Without a leading particle or article, which Wiktionary often leaves out of the title
    // ("the whole nine yards" is filed under "whole nine yards"); not for names (The Simpsons).
    const bare = term.replace(/^(to|a|an|the) /i, '')
    if (bare !== term) out.push(bare)
    // Idioms are filed with "one's" (know one's onions), compounds joined or hyphenated.
    out.push(term.replace(/\b(your|someone's|somebody's|his|her|their)\b/gi, "one's"))
    if (/[ -]/.test(term) && term.split(/[ -]/).length === 2) out.push(term.replace(/[ -]/, ''), term.replace(' ', '-'), term.replace('-', ' '))
    out.push(withoutAccents(term))
  }
  return [...new Set(out.filter(Boolean))]
}

export default {
  id: 'wiktionary',

  async resolve(entries, { getJson }) {
    const result = new Map()
    // One lookup per set of sections, so each request asks only for the categories it needs.
    const groups = Map.groupBy(entries, (e) => sections(e).join('|'))
    for (const [key, group] of groups) {
      const langs = key ? key.split('|') : []
      if (!langs.length) {
        for (const e of group) result.set(e.slug, { url: null, why: `not looked up: Wiktionary has no section for ${e.language}` })
        continue
      }
      const cats = langs.flatMap((l) => (l === TRANSLINGUAL ? [`Category:${l} proper nouns`, `Category:${l} symbols`] : [`Category:${l} lemmas`, `Category:${l} non-lemma forms`]))
      if (langs.includes('Japanese')) cats.push('Category:Japanese romanizations')
      const hits = await lookupTitles(getJson, API, group.flatMap(candidates), { prop: 'categories', cllimit: 'max', clcategories: cats.join('|') })
      for (const entry of group) result.set(entry.slug, decide(entry, langs, hits))
    }
    for (const [slug, r] of result) if (r.romanization) result.set(slug, await kana(getJson, r))
    const names = entries.filter((e) => e.category === 'name' && result.get(e.slug).url)
    for (const e of names) result.set(e.slug, await forJudge(getJson, result.get(e.slug)))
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
    const cats = new Set((hit.page.categories ?? []).map((c) => c.title.replace(/^Category:/, '')))
    const has = (lang) =>
      lang === TRANSLINGUAL ? cats.has(`${lang} proper nouns`) && !cats.has(`${lang} symbols`) : cats.has(`${lang} lemmas`) || cats.has(`${lang} non-lemma forms`)
    const lang = langs.find(has)
    if (!lang) {
      tried.push(`"${hit.title}": no ${langs.join('/')} section`)
      continue
    }
    const how = [title === asTitle(entry.term) ? 'term' : title === asTitle(entry.original ?? '') ? 'original form' : `variant "${title}"`]
    if (hit.redirect) how.push(`redirected to "${hit.title}"`)
    return {
      url: pageUrl(WIKI, hit.title, lang),
      why: `${lang} section of "${hit.title}" (${how.join(', ')})`,
      title: hit.title,
      lang,
      ...(lang === 'Japanese' && cats.has('Japanese romanizations') ? { romanization: true } : {}),
    }
  }
  return { url: null, why: tried.join('; ') || 'nothing to look up' }
}

// A Japanese romanization page points to the kana spelling ({{ja-romanization of|すし}}).
async function kana(getJson, r) {
  const res = await getJson(`${API}?${new URLSearchParams({ action: 'parse', format: 'json', formatversion: '2', prop: 'wikitext', page: r.title })}`)
  const wikitext = res.parse?.wikitext ?? ''
  const section = wikitext.slice(Math.max(0, wikitext.indexOf('==Japanese==')))
  const to = section.match(/\{\{ja-romanization of\|([^|}]+)/)?.[1]?.trim()
  const { romanization, ...rest } = r
  if (!to) return rest
  return { ...rest, url: pageUrl(WIKI, to, 'Japanese'), why: `${r.why}, a romanization of "${to}"`, title: to }
}

// What the judge needs for a name's page: the definitions of its section, as text.
async function forJudge(getJson, r) {
  let definitions = []
  try {
    const res = await getJson(REST + encodeURIComponent(r.title.replace(/ /g, '_')))
    const lang = Object.values(res).flat().find((x) => x.language === r.lang)
    definitions = (lang?.definitions ?? []).map((d) => d.definition.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
  } catch {} // no definitions for the judge: it decides on the title alone
  const senses = definitions.slice(0, 5).map((d, i) => `(${String.fromCharCode(97 + i)}) ${d}`)
  const about = senses.length ? `its senses: ${senses.join(' ')}` : 'no senses found'
  return { ...r, check: { options: [{ label: `Wiktionary "${r.title}", ${r.lang} section, ${about}`.slice(0, 500), url: r.url }] } }
}
