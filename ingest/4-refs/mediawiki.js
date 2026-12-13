// What Wiktionary and Wikipedia share: they run MediaWiki, whose API looks up 50 page titles per
// request.

const BATCH = 50
// Characters a page title can't have; a term with one has no page of that name.
const INVALID = /[#<>[\]{}|\u0000-\u001f]/

/**
 * The address of a page on a MediaWiki wiki (`base` ends in /wiki/), with an optional section.
 * Letters stay readable (сорока_на_хвосте_принесла); only what would break the address is
 * encoded.
 */
export function pageUrl(base, title, section) {
  const enc = (s) => s.replace(/ /g, '_').replace(/[%?#"\s]/g, (c) => encodeURIComponent(c))
  return base + enc(title) + (section ? `#${enc(section)}` : '')
}

/**
 * Looks up `titles` on the wiki whose API is at `api`, following redirects, with the query
 * parameters `params` (prop=…). Returns a Map from every title asked for to
 * { title, redirect, fragment, page }: `title` is the page reached, `redirect` true if a
 * redirect led there (and `fragment` the section it points to), and `page` the API's page
 * object, with continued lists (categories…) joined, or null when there is no such page.
 */
export async function lookupTitles(getJson, api, titles, params) {
  const out = new Map()
  const valid = [...new Set(titles)].filter((t) => {
    const ok = t && !INVALID.test(t) && new TextEncoder().encode(t).length <= 255
    if (!ok) out.set(t, { title: t, redirect: false, page: null })
    return ok
  })
  for (let i = 0; i < valid.length; i += BATCH) {
    const batch = valid.slice(i, i + BATCH)
    const pages = new Map()
    const normalized = new Map()
    const redirects = new Map()
    let cont = {}
    for (;;) {
      const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', titles: batch.join('|'), ...params, ...cont })
      const res = await getJson(`${api}?${query}`)
      if (res.error) throw new Error(`${api}: ${res.error.code}: ${res.error.info}`)
      for (const n of res.query?.normalized ?? []) normalized.set(n.from, n.to)
      for (const r of res.query?.redirects ?? []) redirects.set(r.from, r)
      for (const p of res.query?.pages ?? []) pages.set(p.title, merge(pages.get(p.title), p))
      if (!res.continue) break
      cont = res.continue
    }
    for (const asked of batch) {
      const name = normalized.get(asked) ?? asked
      const r = redirects.get(name)
      const title = r?.to ?? name
      const page = pages.get(title)
      const exists = page && !page.missing && !page.invalid
      out.set(asked, { title, redirect: Boolean(r), fragment: r?.tofragment ?? null, page: exists ? page : null })
    }
  }
  return out
}

// A page object answered in parts (continuation): lists joined, other fields kept.
function merge(a, b) {
  if (!a) return b
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = Array.isArray(v) && Array.isArray(a[k]) ? [...a[k], ...v] : (a[k] ?? v)
  return out
}
