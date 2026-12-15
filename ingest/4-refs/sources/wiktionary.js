// Wiktionary: every entry. A candidate is a language section of a page (page#Language), found
// under the term, the original form, their spellings without accents or marks, in another case,
// hyphenated, spaced or joined, without punctuation or a leading article, with "one's", by a
// guessed lemma (English words), or under a title the proposer gave. The judge reads, for the
// sections in a language that can fit the entry, their parts of speech, senses and first
// etymology line; other sections only by name.

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { aboutOf, asTitle, cut, isEnglish, isName, spacings, stems, withOnes, withoutAccents, withoutArticle, withoutMarks, words } from '../terms.js'
import { parsePage } from '../wikitext.js'

const API = 'https://en.wiktionary.org/w/api.php'
const WIKI = 'https://en.wiktionary.org/wiki/'
// Entries looked up together: their pages are parsed, and their wikitext dropped, before the next.
const CHUNK = 500

// Wiktionary's names for the languages it names differently from the data, or splits.
const LANGUAGES = {
  Greek: ['Greek', 'Ancient Greek'],
  Norwegian: ['Norwegian Bokmål', 'Norwegian Nynorsk', 'Norwegian'],
  Nahuatl: ['Classical Nahuatl', 'Nahuatl'],
  'Anglo-French': ['Anglo-Norman'],
  Chinese: ['Chinese', 'Mandarin'],
  Cantonese: ['Cantonese', 'Chinese'],
}

/** The section languages that can fit an entry; Translingual for scientific names. */
function fitting(entry) {
  const own = entry.language ? (LANGUAGES[entry.language] ?? [entry.language]) : ['English']
  return [null, 'English', 'Latin'].includes(entry.language) ? [...own, 'Translingual'] : own
}

/** The titles to try, in order: Map from title to how it was found. */
export function titles(entry, proposed = []) {
  const out = new Map()
  const add = (t, via) => t && !out.has(t) && out.set(t, via)
  const term = asTitle(entry.term)
  const bases = [[term, 'term'], [entry.original ? asTitle(entry.original) : null, 'original']]
  if (!isName(entry)) bases.push([withoutArticle(term), 'no-article'], [withOnes(term), "one's"])
  for (const [b] of [...bases]) if (b && /[,.!?;:]/.test(b)) bases.push([b.replace(/[,.!?;:]/g, '').replace(/\s+/g, ' ').trim(), 'no-punctuation'])
  for (const [b] of [...bases]) if (b) for (const s of spacings(b)) bases.push([s, 'spacing'])
  for (const [b, via] of bases) add(b, via)
  for (const [b] of bases) {
    if (!b) continue
    add(b[0].toLowerCase() + b.slice(1), 'lowercase')
    add(b[0].toUpperCase() + b.slice(1), 'uppercase')
    add(b.toLowerCase(), 'lowercase')
    add(withoutMarks(b), 'no-marks')
    add(withoutAccents(b), 'no-accents')
    add(withoutAccents(b).toLowerCase(), 'no-accents')
  }
  if (!isName(entry) && isEnglish(entry)) {
    for (const b of new Set([term, term.toLowerCase(), withoutArticle(term), withoutArticle(term).toLowerCase()])) for (const s of stems(b)) add(s, 'stem')
  }
  for (const t of proposed) add(t, 'proposed')
  return out
}

// Detail per level: the judge's text for an entry is made shorter, level by level, until it fits.
const LEVELS = [
  { senses: 12, sense: 140, ety: 160, pages: 99 },
  { senses: 6, sense: 110, ety: 110, pages: 99 },
  { senses: 3, sense: 90, ety: 80, pages: 99 },
  { senses: 2, sense: 70, ety: 0, pages: 12 },
  { senses: 1, sense: 60, ety: 0, pages: 7 },
]
const STOP = new Set(['that', 'this', 'with', 'from', 'which', 'were', 'have', 'they', 'their', 'there', 'about', 'word', 'words', 'means', 'meaning', 'called', 'named', 'also', 'used', 'into', 'like', 'than', 'then', 'when', 'what', 'some', 'more', 'most', 'other', 'only', 'same', 'english', 'language'])
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export default {
  id: 'wiktionary',

  /** Each entry's pages: [{ title, via, redirectedFrom, sections: [{ lang, url, etymology, parts }] }]. */
  async find(entries, proposed, { getJson }) {
    const out = new Map()
    for (let i = 0; i < entries.length; i += CHUNK) {
      const chunk = entries.slice(i, i + CHUNK)
      const tried = new Map(chunk.map((e) => [e.slug, titles(e, proposed.get(e.slug)?.wiktionary)]))
      const hits = await lookupTitles(getJson, API, [...tried.values()].flatMap((t) => [...t.keys()]), { prop: 'revisions', rvprop: 'content', rvslots: 'main' })
      const parsed = new Map()
      for (const e of chunk) {
        const pages = []
        for (const [asked, via] of tried.get(e.slug)) {
          const hit = hits.get(asked)
          const wikitext = hit?.page?.revisions?.[0]?.slots?.main?.content
          if (wikitext == null || pages.some((p) => p.title === hit.title)) continue
          if (!parsed.has(hit.title)) parsed.set(hit.title, parsePage(wikitext).map((s) => ({ ...s, url: pageUrl(WIKI, hit.title, s.lang) })))
          pages.push({ title: hit.title, via, redirectedFrom: hit.redirect ? asked : null, sections: parsed.get(hit.title) })
        }
        out.set(e.slug, pages)
      }
    }
    return out
  },

  /** The judge's text about an entry's pages at a level of detail, and its options. */
  describe(entry, pages, level, shuffle) {
    const L = LEVELS[level]
    const own = fitting(entry)
    const notes = aboutOf(entry)
    // Other languages' sections are shown in full when the notes name the language.
    const detailed = (lang) => own.includes(lang) || lang === 'English' || lang === 'Translingual' || new RegExp(`(^|[^\\p{L}])${escape(lang)}([^\\p{L}]|$)`, 'u').test(notes)
    const keyWords = new Set(words(notes).filter((w) => w.length >= 4 && !STOP.has(w)))
    const relevant = (t) => words(t).some((w) => keyWords.has(w))
    // Pages with a fitting section that has a sense sharing a word with the entry first, then
    // pages with a fitting section, then the rest.
    const rank = (page) => {
      const secs = page.sections.filter((s) => own.includes(s.lang))
      if (secs.some((s) => s.parts.some((p) => p.senses.some(relevant)))) return 0
      return secs.length ? 1 : 2
    }
    const shown = shuffle([...pages].sort((a, b) => rank(a) - rank(b)).slice(0, L.pages))
    const lines = [`Wiktionary (section languages that fit: ${own.join(', ')}):`]
    const options = []
    for (const page of shown) {
      lines.push(`  Page "${page.title}"${page.redirectedFrom ? ` (redirected from "${page.redirectedFrom}")` : ''}:`)
      const others = []
      for (const s of page.sections) {
        const n = options.push({ url: s.url, label: `${page.title}#${s.lang}`, via: page.via })
        if (!detailed(s.lang)) {
          others.push(`${n} ${s.lang}`)
          continue
        }
        lines.push(`    ${n}. ${page.title}#${s.lang}`)
        if (s.etymology && L.ety) lines.push(`       etymology: ${cut(s.etymology, L.ety)}`)
        // Up to L.senses senses: the first, those sharing a word with the entry, the first of
        // each part of speech, then the rest; shown in page order, with their numbers.
        const all = s.parts.flatMap((part, pi) => part.senses.map((t, si) => ({ pi, si, t })))
        const keep = new Set([...new Set([...all.slice(0, 1), ...all.filter((x) => relevant(x.t)), ...all.filter((x) => x.si === 0), ...all])].slice(0, L.senses))
        for (const [pi, part] of s.parts.entries()) {
          const these = all.filter((x) => x.pi === pi && keep.has(x))
          const more = part.senses.length - these.length
          const rest = more ? ` (${these.length ? `+${more} more` : `${more} senses not shown`})` : ''
          lines.push(`       ${part.pos}: ${these.map((x) => `(${x.si + 1}) ${cut(x.t, L.sense)}`).join(' ')}${rest}`)
        }
        if (!s.parts.length) lines.push('       (no definitions)')
      }
      if (others.length) lines.push(`    other sections: ${others.join(', ')}`)
    }
    if (shown.length < pages.length) lines.push(`  (${pages.length - shown.length} more pages not shown)`)
    return { lines, options }
  },
}
