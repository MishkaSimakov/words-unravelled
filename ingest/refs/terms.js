// How a term is written when it is looked up in a reference.

/** A term as a page title: curly apostrophes made straight, spaces squeezed. */
export const asTitle = (text) => text.replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim()
