// The reference sources, one module each:
//
//   { id, async resolve(entries, ctx) }
//
// `id` is the source's id in toolkit/src/model/refs.js, which also has its name and site.
// `resolve` returns a Map from the slug of every entry it is given to { url, why, check? }:
// `url` is the page's address, or null when the source has no page for the entry; `why` says
// how that was decided, for review; `check`, when the source can't tell by itself, is
// { options: [{ label, url }] }: the pages that may be the entry's, described for the judge
// (../judge.js), which keeps one of them or none. `ctx` holds { getJson, getText, cacheDir }
// (../http.js). Adding a source is adding its module here and its id to the toolkit.

import etymonline from './etymonline.js'
import wikipedia from './wikipedia.js'
import wiktionary from './wiktionary.js'

export const SOURCES = [wiktionary, wikipedia, etymonline]
