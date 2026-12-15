// The reference sources, one module each:
//
//   { id, async find(entries, proposed, ctx), describe(entry, candidates, level, shuffle) }
//
// `id` is the source's id in toolkit/src/model/refs.js, which also has its name and site.
// `find` returns a Map from the slug of every entry it is given to the entry's candidate pages
// (a list, in a form of the source's own; empty when it has none). It looks up the titles its
// own rules give and those the proposer gave (`proposed`: Map from slug to { [id]: [titles] },
// ../propose.js). `ctx` holds { getJson, getText, cacheDir } (../http.js).
// `describe` gives the judge's text about an entry's candidates, { lines, options }: `lines`
// to read, `options` the pages to choose from, numbered from 1 in the lines, as
// [{ url, label, via }] (`via`: how the page was found, for review). `level` (0 to 4) asks for
// less detail as it grows, for an entry whose text is too long; `shuffle(list)` reorders a list
// (the judge asks twice, in different orders).
// Adding a source is adding its module here and its id to the toolkit.

import etymonline from './etymonline.js'
import wikipedia from './wikipedia.js'
import wiktionary from './wiktionary.js'

export const SOURCES = [wiktionary, wikipedia, etymonline]
