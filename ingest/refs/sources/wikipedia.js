// Wikipedia: the article about exactly the thing an entry is. An article of the same title is
// often about something else, so what counts depends on the entry's category:
//
// - names and about-language (people, places, works, languages, scripts): the article of that
//   title, also through a redirect (C. T. Onions -> Charles Talbut Onions);
// - expressions: the article of that title, but not through a redirect (an idiom often
//   redirects to a list of idioms or to a related topic);
// - words and word parts: only an article about the word itself, as its short description
//   says ("English word", "slang term"…), not through a redirect. "pillow" has an article,
//   but about pillows.
//
// A disambiguation page never counts (Thomas Young).

import { lookupTitles, pageUrl } from '../mediawiki.js'
import { asTitle } from '../terms.js'

const API = 'https://en.wikipedia.org/w/api.php'
const WIKI = 'https://en.wikipedia.org/wiki/'

// A short description that says the article is about a word or phrase.
const ABOUT_WORDS = /\b(word|words|term|phrase|expression|idiom|idiomatic|slang|neologism|acronym|initialism|abbreviation|interjection|profanity|slur|pejorative|epithet|euphemism|saying|proverb|catchphrase|greeting|loanword|letter|suffix|prefix|affix|toponym|exonym|nickname|onomatopoeia|portmanteau|palindrome|pangram|spelling)\b/i

/** The titles to try, in order: with the gloss first, as Wikipedia disambiguates (Phoenix (city)). */
export function candidates(entry) {
  const term = asTitle(entry.term)
  return entry.gloss ? [`${term} (${asTitle(entry.gloss)})`, term] : [term]
}

// Titles that differ only in case, spacing or punctuation: a redirect between them is no change
// of subject.
const loose = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export default {
  id: 'wikipedia',
  name: 'Wikipedia',

  async resolve(entries, { getJson }) {
    const hits = await lookupTitles(getJson, API, entries.flatMap(candidates), { prop: 'pageprops|description', ppprop: 'disambiguation' })
    return new Map(entries.map((e) => [e.slug, decide(e, hits)]))
  },
}

function decide(entry, hits) {
  const tried = []
  for (const asked of candidates(entry)) {
    const hit = hits.get(asked)
    if (!hit?.page) {
      tried.push(`"${asked}": no article`)
      continue
    }
    if (hit.page.pageprops && 'disambiguation' in hit.page.pageprops) {
      tried.push(`"${hit.title}": disambiguation page`)
      continue
    }
    const desc = hit.page.description ?? ''
    const about = `"${hit.title}"${desc ? ` (${desc})` : ''}`
    const moved = hit.redirect && loose(asked) !== loose(hit.title)
    const via = moved ? `, redirected from "${asked}"` : ''
    const accept = () => ({ url: pageUrl(WIKI, hit.title, hit.fragment), why: `article ${about}${via}` })
    const reject = (reason) => tried.push(`${about}: ${reason}`)

    if (entry.category === 'name' || entry.category === 'about-language') return accept()
    if (moved) {
      reject(`redirected from "${asked}", likely a related topic`)
      continue
    }
    if (entry.category === 'expression' || ABOUT_WORDS.test(desc)) return accept()
    reject('about the thing, not the word')
  }
  return { url: null, why: tried.join('; ') || 'nothing to look up' }
}
