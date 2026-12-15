// Reference links: the pages of other references (dictionaries, encyclopedias) about an entry.
//
// Every entry has `refs`, with a key for every source here, in this order: the address of the
// source's page about the entry, or null when the source has none. A missing key means the
// entry hasn't been looked up in that source yet. The links are found by ingest/4-refs/ and
// can be corrected by hand; the site shows them as they are stored.

export const REF_SOURCES = [
  { id: 'wiktionary', name: 'Wiktionary', host: 'en.wiktionary.org' },
  { id: 'wikipedia', name: 'Wikipedia', host: 'en.wikipedia.org' },
  { id: 'etymonline', name: 'Etymonline', host: 'www.etymonline.com' },
]

export const REF_IDS = REF_SOURCES.map((s) => s.id)

/** Whether `url` can be a link of the source `id`: an https address on the source's host. */
export function refUrlValid(id, url) {
  const source = REF_SOURCES.find((s) => s.id === id)
  if (!source || typeof url !== 'string' || /\s/.test(url)) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.host === source.host && u.pathname.length > 1
  } catch {
    return false
  }
}

/**
 * What a link points to, readable: { title, section } (section null without one), from the
 * address's last path segment and its fragment (https://en.wiktionary.org/wiki/λόγος#Ancient_Greek
 * -> λόγος, Ancient Greek).
 */
export function refPage(url) {
  const u = new URL(url)
  const read = (text) => {
    try {
      text = decodeURIComponent(text)
    } catch {} // a malformed escape: shown as it is
    return text.replace(/_/g, ' ')
  }
  return { title: read(u.pathname.replace(/^\/(wiki|word)\//, '')), section: u.hash.length > 1 ? read(u.hash.slice(1)) : null }
}

/** `refs` with its keys in REF_SOURCES order (unknown keys last), so the data keeps one order. */
export function orderedRefs(refs) {
  const keys = [...REF_IDS.filter((id) => id in refs), ...Object.keys(refs).filter((k) => !REF_IDS.includes(k))]
  return Object.fromEntries(keys.map((k) => [k, refs[k]]))
}

/** The sources an entry hasn't been looked up in. */
export const refsMissing = (entry) => REF_IDS.filter((id) => !Object.hasOwn(entry.refs ?? {}, id))
