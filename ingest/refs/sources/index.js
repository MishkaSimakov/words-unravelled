// The reference sources. Each is a module of its own:
//
//   { id, name, async resolve(entries, ctx) }
//
// `resolve` returns a Map from the slug of every entry it is given to { url, why }: `url` the
// page's address, or null when the source has no page for the entry; `why` says how that was
// decided, for review. `ctx` holds { getJson, getText, cacheDir } (refs/http.js). Adding a
// source is adding its module here.

import etymonline from './etymonline.js'
import wikipedia from './wikipedia.js'
import wiktionary from './wiktionary.js'

export const SOURCES = [wiktionary, wikipedia, etymonline]
