// Edits to an entry's own fields, and deleting entries.

import { REF_IDS, orderedRefs } from '../model/refs.js'
import { ENTRY_KEYS, ordered } from '../model/schema.js'
import { commit, findEntry, onlyFields, replaceEntry } from './commit.js'

// Fields that don't change the slug; term and gloss do, so they have edits of their own.
const SETTABLE = ['original', 'translation', 'language', 'category']

/**
 * Sets an entry's original, translation, language or category. Links aren't rewritten: a link
 * that resolved by the old original form no longer does.
 */
export function setFields(data, slug, fields) {
  onlyFields(fields, SETTABLE, 'setFields')
  const entry = findEntry(data, slug)
  return commit(data, replaceEntry(data, slug, ordered(ENTRY_KEYS, { ...entry, ...fields })))
}

/**
 * Sets some of an entry's reference links: `refs` maps a source (model/refs.js) to the address
 * of its page about the entry, or to null when it has none. Other sources keep their links.
 */
export function setRefs(data, slug, refs) {
  onlyFields(refs, REF_IDS, 'setRefs')
  const entry = findEntry(data, slug)
  return commit(data, replaceEntry(data, slug, ordered(ENTRY_KEYS, { ...entry, refs: orderedRefs({ ...entry.refs, ...refs }) })))
}

/** Deletes an entry with its mentions. Links to it are left as they are and show as plain text. */
export function deleteEntry(data, slug) {
  findEntry(data, slug)
  return commit(data, replaceEntry(data, slug, null))
}
