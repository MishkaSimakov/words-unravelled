// How a term is written when it is looked up in a reference.

/** A term as a page title: curly apostrophes made straight, spaces squeezed. */
export const asTitle = (text) => text.replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim()

/** Without macrons and breves (wīf -> wif, dægmǣl -> dægmæl), which some dictionaries leave out. */
export const withoutMacrons = (text) => text.normalize('NFD').replace(/[̄̆]/g, '').normalize('NFC')

/** Without any accents (café -> cafe, déjà vu -> deja vu). */
export const withoutAccents = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
