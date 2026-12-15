// How an entry is written when it is looked up in a reference, and what the models read of it.

import { parseNote } from '../../toolkit/src/model/links.js'

/** A term as a page title: curly apostrophes made straight, spaces squeezed. */
export const asTitle = (text) => text.replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim()

/** Without any accents (café -> cafe, déjà vu -> deja vu). */
export const withoutAccents = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')

/**
 * Without the marks Wiktionary's page names leave out: macrons and breves (wīf -> wif), the dot
 * of Old English ċ ġ, Russian stress marks, Arabic and Hebrew vowel points.
 */
export const withoutMarks = (text) =>
  text.normalize('NFD').replace(/[̄̆̇]/g, '').replace(/(\p{Script=Cyrillic})[̀́]/gu, '$1').replace(/[ً-ٰٟ֑-ׇ]/g, '').normalize('NFC')

/** Without a leading article or "to" (the whole nine yards -> whole nine yards). */
export const withoutArticle = (text) => text.replace(/^(the|a|an|to) /i, '')

/** With possessives made "one's", as dictionaries file idioms (know your onions -> know one's onions). */
export const withOnes = (text) => text.replace(/\b(your|someone's|somebody's|his|her|their|my|our)\b/gi, "one's")

/** Hyphenated, spaced and joined (high five -> high-five, high five, highfive), for a term with a space or hyphen. */
export const spacings = (text) => (/[ -]/.test(text) ? [text.replace(/ /g, '-'), text.replace(/-/g, ' '), text.replace(/[ -]/g, '')] : [])

const ENDINGS = [
  [/ies$/, 'y'], [/ves$/, 'f'], [/ves$/, 'fe'], [/es$/, ''], [/s$/, ''], [/'s$/, ''],
  [/ied$/, 'y'], [/ed$/, ''], [/ed$/, 'e'], [/(.)\1ed$/, '$1'], [/ing$/, ''], [/ing$/, 'e'], [/(.)\1ing$/, '$1'],
]

/** Guesses at an English word's lemma, an ending taken off (eavesdropping -> eavesdrop, eavesdroppe…). */
export const stems = (word) => [...new Set(ENDINGS.map(([end, to]) => word.replace(end, to)))].filter((s) => s !== word && s.replace(/\W/g, '').length >= 3)

export const isName = (entry) => entry.category === 'name'
/** Whether the entry is English: its language, or none (most names). */
export const isEnglish = (entry) => entry.language === 'English' || entry.language == null

/** The notes of an entry's mentions, as plain text: links become their text. */
export const notesOf = (entry) => entry.mentions.map((m) => parseNote(m.note).map((p) => (typeof p === 'string' ? p : p.text)).join(''))

/** All the entry says about itself: its fields and notes, as one text. */
export const aboutOf = (entry) => [entry.term, entry.gloss, entry.original, entry.translation, ...notesOf(entry)].filter(Boolean).join(' ')

/** A text cut to at most `n` characters, with an ellipsis. */
export const cut = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text)

/** The words of a text, lower case, of two letters or more. */
export const words = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)

/** The entry's fields, on one line, as the models read them. */
export function fieldsOf(entry) {
  return [
    `term: ${entry.term}`,
    entry.gloss && `gloss: ${entry.gloss}`,
    entry.original && entry.original !== entry.term && `original: ${entry.original}`,
    entry.translation && `translation: ${entry.translation}`,
    `language: ${entry.language ?? 'none (English)'}`,
    `category: ${entry.category}`,
  ]
    .filter(Boolean)
    .join(' | ')
}
