// Wiktionary wikitext -> language sections, with their parts of speech, senses and first
// etymology line, as readable text for the judge. Rough but readable: templates that carry meaning
// are rendered, the rest dropped.

const LANGS = {
  en: 'English', enm: 'Middle English', ang: 'Old English', sco: 'Scots', fr: 'French', frm: 'Middle French', fro: 'Old French', xno: 'Anglo-Norman',
  la: 'Latin', 'la-lat': 'Late Latin', 'la-med': 'Medieval Latin', 'la-new': 'New Latin', 'la-vul': 'Vulgar Latin', 'la-cla': 'Classical Latin', ML: 'Medieval Latin', LL: 'Late Latin', VL: 'Vulgar Latin', NL: 'New Latin',
  grc: 'Ancient Greek', el: 'Greek', gkm: 'Byzantine Greek', 'grc-koi': 'Koine Greek',
  de: 'German', gmh: 'Middle High German', goh: 'Old High German', nds: 'Low German', gml: 'Middle Low German', osx: 'Old Saxon',
  nl: 'Dutch', dum: 'Middle Dutch', odt: 'Old Dutch', fy: 'West Frisian', ofs: 'Old Frisian',
  non: 'Old Norse', is: 'Icelandic', da: 'Danish', sv: 'Swedish', no: 'Norwegian', nb: 'Norwegian Bokmål', nn: 'Norwegian Nynorsk', fo: 'Faroese', got: 'Gothic',
  'gem-pro': 'Proto-Germanic', 'gmw-pro': 'Proto-West Germanic', 'ine-pro': 'Proto-Indo-European', 'itc-pro': 'Proto-Italic', 'cel-pro': 'Proto-Celtic', 'sla-pro': 'Proto-Slavic', 'grk-pro': 'Proto-Hellenic',
  it: 'Italian', es: 'Spanish', pt: 'Portuguese', ca: 'Catalan', oc: 'Occitan', pro: 'Old Occitan', ro: 'Romanian', vec: 'Venetian',
  ru: 'Russian', uk: 'Ukrainian', pl: 'Polish', cs: 'Czech', sk: 'Slovak', bg: 'Bulgarian', sh: 'Serbo-Croatian', hr: 'Croatian', sr: 'Serbian', cu: 'Old Church Slavonic', orv: 'Old East Slavic',
  lt: 'Lithuanian', lv: 'Latvian', fi: 'Finnish', et: 'Estonian', hu: 'Hungarian', tr: 'Turkish', ota: 'Ottoman Turkish',
  ar: 'Arabic', he: 'Hebrew', hbo: 'Biblical Hebrew', arc: 'Aramaic', syc: 'Classical Syriac', akk: 'Akkadian', phn: 'Phoenician', egy: 'Egyptian', 'sem-pro': 'Proto-Semitic',
  fa: 'Persian', pal: 'Middle Persian', peo: 'Old Persian', sa: 'Sanskrit', hi: 'Hindi', ur: 'Urdu', bn: 'Bengali', pi: 'Pali', ta: 'Tamil',
  zh: 'Chinese', cmn: 'Mandarin', yue: 'Cantonese', ltc: 'Middle Chinese', och: 'Old Chinese', ja: 'Japanese', ojp: 'Old Japanese', ko: 'Korean', okm: 'Middle Korean',
  vi: 'Vietnamese', th: 'Thai', ms: 'Malay', id: 'Indonesian', tl: 'Tagalog', haw: 'Hawaiian', mi: 'Maori',
  cy: 'Welsh', wlm: 'Middle Welsh', owl: 'Old Welsh', ga: 'Irish', sga: 'Old Irish', mga: 'Middle Irish', gd: 'Scottish Gaelic', kw: 'Cornish', br: 'Breton', gv: 'Manx', xcg: 'Cisalpine Gaulish', xtg: 'Gaulish',
  eu: 'Basque', sw: 'Swahili', af: 'Afrikaans', nci: 'Classical Nahuatl', nah: 'Nahuatl', qu: 'Quechua', tpw: 'Old Tupi', tup: 'Tupi', yi: 'Yiddish', mul: 'Translingual', bo: 'Tibetan', mn: 'Mongolian',
}
const langName = (code) => LANGS[code] ?? code

// Headers under a language that are not parts of speech.
const NOT_POS = /^(Etymology|Pronunciation|Alternative forms|Alternative spellings|Usage notes|Synonyms|Antonyms|Derived terms|Related terms|Translations|Descendants|See also|References|Further reading|Anagrams|Conjugation|Declension|Inflection|Hyponyms|Hypernyms|Coordinate terms|Quotations|Mutation|Compounds|Collocations|Trivia|Meronyms|Holonyms|Statistics|Notes|Gallery|Glyph origin|Readings|Paronyms|Troponyms|External links|Idioms|Proverbs|Phrasal verbs|Abbreviations|Production|Etymology tree)\b/i

const FORM_OF_ALIAS = {
  'ellip of': 'ellipsis of', 'clip of': 'clipping of', 'former name of': 'former name of', 'nickname for': 'nickname for',
  'alt form': 'alternative form of', 'alt form of': 'alternative form of', 'alt sp': 'alternative spelling of', 'alt-sp': 'alternative spelling of', altform: 'alternative form of', 'alt sp of': 'alternative spelling of',
  'syn of': 'synonym of', 'abbr of': 'abbreviation of', 'init of': 'initialism of', 'infl of': 'inflection of', 'pl of': 'plural of', 'obs form': 'obsolete form of', 'obs sp': 'obsolete spelling of',
  'standard spelling of': 'standard spelling of', 'short for': 'short for', 'clip of': 'clipping of', 'ellipsis of': 'ellipsis of', 'female equivalent of': 'female equivalent of', 'agent noun of': 'agent noun of',
  'romanization of': 'romanization of', ellipsis: 'ellipsis of', 'pinyin reading of': 'pinyin reading of', 'archaic form of': 'archaic form of', 'archaic spelling of': 'archaic spelling of',
  'nonstandard form of': 'nonstandard form of', 'nonstandard spelling of': 'nonstandard spelling of', 'rare form of': 'rare form of', 'rare spelling of': 'rare spelling of', 'eye dialect of': 'eye dialect of',
  'present participle of': 'present participle of', 'past participle of': 'past participle of', 'en-past of': 'simple past and past participle of', 'en-ing form of': 'present participle of',
  'en-third-person singular of': 'third-person singular of', 'en-simple past of': 'simple past of', 'en-comparative of': 'comparative of', 'en-superlative of': 'superlative of', 'en-archaic second-person singular of': 'archaic second-person singular of',
}
const isFormOf = (name) => name in FORM_OF_ALIAS || / of$/.test(name)
const ETYM = { inherited: 'inherited', derived: 'derived', borrowed: 'borrowed', 'm+': 'mention', inh: 'inherited', 'inh+': 'inherited', der: 'derived', 'der+': 'derived', bor: 'borrowed', 'bor+': 'borrowed', lbor: 'borrowed', uder: 'derived', ubor: 'borrowed', slbor: 'borrowed', obor: 'borrowed', 'der-lite': 'derived', calque: 'calque', cal: 'calque', clq: 'calque', 'partial calque': 'calque', pcal: 'calque', 'semantic loan': 'loan', sl: 'loan', translit: 'loan', psm: 'loan' }
const ETYM_PREFIX = { 'inh+': 'Inherited from ', 'der+': 'Derived from ', 'bor+': 'Borrowed from ', calque: 'Calque of ', cal: 'Calque of ', clq: 'Calque of ', 'semantic loan': 'Semantic loan from ', sl: 'Semantic loan from ', psm: 'Phono-semantic matching of ' }
const DROP = new Set(['senseno', 'ja-kanjitab', 'zh-forms', 'zh-ref', 'zh-only', 'zh-div', 'zh-used', 'zh-used2', 'zh-classifier', 'zh-alt-lb', 'col-top', 'col-bottom', 'box', 'ref', 'hanja-hunmong', 'ar-rootbox', 'IPAlink', '+obj', 'sid', 'nonlemma', 'etymid', 'box-top', 'box-bottom', 'senseid', 'anchor', 'rfdef', 'rfc', 'rfv', 'rfd', 'attention', 'cln', 'c', 'C', 'topics', 'top', 'catlangname', 'categorize', 'defdate', 'def-date', 'etydate', 'ux', 'uxi', 'usex', 'syn', 'ant', 'hyper', 'hypo', 'cot', 'coi', 'mer', 'holo', 'tropo', 'nb...', 'wikipedia', 'wp', 'wikispecies', 'slim-wikipedia', 'swp', 'commons', 'rfquote', 'rfex', 'nbsp', 'refn', 'cite-web', 'R:Etymonline', 'IPA', 'audio', 'rfe', 'rfm', 'tlb', 'gloss-lite', 'checksense', 'rfclarify', 'rfquotek', 'rfcite', 'tea room', 'rfv-sense', 'rfd-sense', 'rfc-sense', 'quote', 'seemoreCites', 'seeCites', 'seemoreCites', 'pos_n', 'wtorw', 'R:OED Online', 'was wotd', 'stroke order', 'multiple images', 'Han simp', 'pedialite', 'm-self', 'l-self', 'C.', 'etystub', 'rfetym', 'unknown', 'unk', 'root', 'dercat', 'etyl'])

function parseArgs(body) {
  const parts = body.split('|')
  const name = parts[0].trim()
  const pos = []
  const named = {}
  for (const p of parts.slice(1)) {
    const m = p.match(/^\s*([\w\s-]+?)\s*=(.*)$/s)
    if (m) named[m[1]] = m[2].trim()
    else pos.push(p.trim())
  }
  return { name, pos, named }
}

const joinList = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1))

function labels(args) {
  const out = []
  let glue = false
  for (const a of args) {
    if (!a) continue
    if (a === '_') {
      glue = true
      continue
    }
    if ((a === 'and' || a === 'or') && out.length) {
      out[out.length - 1] += ` ${a}`
      glue = true
      continue
    }
    if (glue && out.length) out[out.length - 1] += ` ${a}`
    else out.push(a)
    glue = false
  }
  return out.join(', ')
}

function placeText(pos, named) {
  // {{place|en|city/county seat|co/Ness County|s/Kansas|c/USA}}, {{place|en|@ellip of:X|city|c/Argentina}},
  // or the newer {{place|en|A <<river>> in <<c/Russia>>}} (<<…>> was made ⟪…⟫ by render).
  const holo = (x) => x.replace(/^[^/[\]]+\/(.+)$/, '$1').replace(/:(Suf|Pref|full|the|def|also)$/i, '')
  let pre = ''
  let s = ''
  let prev = null
  for (const a of pos.slice(1).filter(Boolean)) {
    if (a.startsWith('@')) {
      const [what, x] = a.slice(1).split(':')
      pre += `${FORM_OF_ALIAS[what] ?? what} ${x ?? ''}: `
      continue
    }
    if (a.includes('⟪')) {
      s += (s ? ' ' : '') + a.replace(/⟪([^⟫]*)⟫/g, (_, x) => holo(x))
      prev = 'text'
      continue
    }
    if (prev === null) {
      const what = joinList(a.split('/').map((t) => t.trim()).filter((t) => t && t !== 'and' && t !== 'or'))
      s = /^(a|an|the|one|several|any|various)\b/i.test(what) ? what : `${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`
      prev = 'type'
    } else if (/^[^/[\]\s]+(?:[ -][^/[\]\s]+)*(:[A-Za-z]+)?\/./.test(a)) {
      s += prev === 'holo' ? `, ${holo(a)}` : prev === 'type' ? ` in ${holo(a)}` : ` ${holo(a)}`
      prev = 'holo'
    } else {
      s += a === ';' ? ';' : ` ${a}`
      prev = 'text'
    }
  }
  s = pre + (s || 'a place')
  const t = named.t || named.t1
  return t ? `${t} (${s})` : s
}

function template(body) {
  const { name, pos, named } = parseArgs(body)
  const lname = name.toLowerCase()
  switch (lname) {
    case 'l': case 'll': case 'link': case 'm': case 'mention': case 'l-lite': case 'm-lite': case 'ja-l': case 'ja-r': case 'zh-l': case 'ko-l': {
      const term = name.startsWith('ja') || name.startsWith('zh') || name.startsWith('ko') ? pos[0] : pos[2] || pos[1]
      const t = named.t || named.gloss || (name.startsWith('ja') || name.startsWith('zh') ? pos[2] : pos[3])
      return (term ?? '').replace(/^\*/, '') + (t ? ` ("${t}")` : '')
    }
    case 'lb': case 'lbl': case 'label': case 'term-label': case 'lbo':
      return `(${labels(pos.slice(1))})`
    case 'gloss': case 'gl': case 'q': case 'qual': case 'qualifier': case 'i': case 'qf': case 'sense': case 's': case 'ng': case 'q-lite':
      return `(${pos.filter(Boolean).join(', ')})`
    case 'non-gloss definition': case 'non-gloss': case 'n-g': case 'ngd': case 'n-g-lite':
      return pos[0] ?? ''
    case 'w': case 'pedia': case 'wikipedia link': case 'wlink': case 'wtorw':
      return pos[1] || pos[0] || ''
    case 'taxlink': case 'taxfmt': case 'vern': case 'taxlinknew': case 'taxlinkwiki': case 'sic': case 'lang': case 'smallcaps': case 'sc': case 'nowrap': case 'small': case 'upright': case 'ipachar': case 'ipachar2': case 'unsupported': case 'native or resident of':
      return lname === 'lang' ? (pos[1] ?? '') : lname === 'native or resident of' ? `a native or resident of ${pos[1] ?? ''}` : (pos[0] ?? '')
    case '1': case 'cap': case 'capitalize':
      return (pos[0] ?? '').replace(/^\p{Ll}/u, (c) => c.toUpperCase())
    case 'given name': case 'historical given name': {
      const gender = pos[1] && !/^(a|an)$/.test(pos[1]) ? `${pos[1]} ` : ''
      let s = `a ${gender}given name`
      if (named.from) s += ` from ${named.from.split(/[,<]/)[0].split(':').map(langName).join(' ')}`
      if (named.dimof || named.diminutive) s += `, diminutive of ${named.dimof || named.diminutive}`
      if (named.eq) s += `, equivalent to ${named.eq}`
      return s
    }
    case 'surname': {
      let s = `a ${pos[1] && pos[1] !== 'surname' ? `${pos[1]} ` : ''}surname`
      if (named.from) s += ` from ${named.from.split(/[,<]/)[0].split(':').map(langName).join(' ')}`
      return s
    }
    case 'place':
      return placeText(pos, named)
    case 'demonym-noun': return `a native or inhabitant of ${pos[1] ?? ''}`
    case 'demonym-adj': return `of, from or relating to ${pos[1] ?? ''}`
    case 'ja-romanization of': return `Romanization of ${pos.filter(Boolean).join(', ')}`
    case 'ja-see': case 'ja-see-kango': case 'zh-see': case 'ko-see': return `see ${pos.filter((p) => p && !/^[a-z]+$/.test(p)).slice(0, 4).join(', ') || pos[0]}`
    case 'only used in': case 'only in': return `only used in ${pos[1] ?? ''}`
    case '&lit': return `used other than figuratively or idiomatically: see ${pos.slice(1).filter(Boolean).join(', ')}`
    case 'named-after': return `named after ${pos[1] ?? ''}`
    case 'coinage': case 'coined': return `coined by ${pos[1] ?? ''}`
    case 'onomatopoeic': case 'onom': return 'onomatopoeic'
    case 'doublet': case 'dbt': return `doublet of ${pos.slice(1).filter(Boolean).join(', ')}`
    case 'back-formation': case 'back-form': case 'bf': return `back-formation from ${pos[1] ?? ''}`
    case 'clipping': case 'clip': return `clipping of ${pos[1] ?? ''}`
    case 'blend': case 'compound': case 'com': case 'affix': case 'af': case 'prefix': case 'pre': case 'suffix': case 'suf': case 'confix': case 'con': case 'surf': case 'com+': case 'circumfix': case 'infix':
      return pos.slice(1).filter(Boolean).join(' + ')
    case 'cog': case 'cognate': case 'noncog': case 'ncog': case 'noncognate':
      return `${langName(pos[0])} ${pos[2] || pos[1] || ''}`.trim()
    case 'taxon': return `a taxonomic ${pos[0] ?? ''} within the ${pos[1] ?? ''} ${pos[2] ?? ''}${pos[3] ? ` (${pos[3]})` : ''}`
    case 'abbreviation': case 'abbrev': return 'abbreviation'
    case 'initialism': return `initialism of ${pos[1] ?? ''}`
    case 'acronym': return `acronym of ${pos[1] ?? ''}`
    case 'langname': return langName(pos[0])
    case 'zh-mw': case 'zh-x': case 'ja-usex': case 'ko-usex': return ''
    case 'ja-def': return `(${pos[0] ?? ''})`
    case 'head': return ''
    case 'cyrl-def': case 'grek-def':
    case 'latn-def': return `${pos[1] ?? 'letter'} of the Latin-script letter ${pos[2] ?? ''}`
    case 'chemical element symbol': return `symbol for ${pos[0] ?? ''}`
    case 'glossary': return pos[1] || pos[0] || ''
    case 'angbr': return `⟨${pos[0] ?? ''}⟩`
    case 'qv': return 'q.v.'
    case 'ltc-l': case 'och-l': case 'okm-l': case 'lg': case 'ipafont': case 'sup': case 'u': return pos[0] ?? ''
    case 'ce': return 'CE'
    case 'iso 639': return 'ISO 639'
    case 'unc': case 'uncertain': return 'uncertain'
    case 'coin': return `coined by ${pos[1] ?? ''}`
    case 'pseudo-loan': case 'pl': return `pseudo-loan from ${langName(pos[1])} ${pos[2] ?? ''}`
    case 'surface analysis': return `by surface analysis, ${pos.slice(1).filter(Boolean).join(' + ')}`
    case 'internationalism': return 'internationalism'
    case 'deverbal': return 'deverbal'
    case 'alt case': return `alternative letter-case form of ${pos[1] ?? ''}`
    case ',': return ','
    case 'ety': case 'etymon': {
      if (!named.text) return ''
      return etyTerms(pos).map((t) => `${t.verb ? `${t.verb} from ` : ''}${langName(t.code)} ${t.term}`).join(', ')
    }
  }
  if (lname === 'm+') return `${langName(pos[0])} ${pos[2] || pos[1] || ''}${named.t ? ` ("${named.t}")` : ''}`
  if (lname in ETYM) {
    const term = pos[3] || pos[2] || ''
    const g = named.t || named.gloss || pos[4]
    return `${ETYM_PREFIX[lname] ?? ''}${langName(pos[1])} ${term}${g ? ` ("${g}")` : ''}`.trim()
  }
  if (isFormOf(lname)) {
    const what = FORM_OF_ALIAS[lname] ?? lname.replace(/-/g, ' ')
    if (lname === 'inflection of' || lname === 'infl of') {
      const tags = pos.slice(3).filter(Boolean).join(' ')
      return `inflection of ${pos[2] || pos[1] || ''}${tags ? ` (${tags})` : ''}`
    }
    const target = lname === 'romanization of' || lname === 'pinyin reading of' ? pos[0] : pos[2] || pos[1] || pos[0] || ''
    const g = named.t || named.gloss || pos[3]
    return `${what} ${target}${g ? ` ("${g}")` : ''}`
  }
  if (DROP.has(name) || DROP.has(lname) || /^R:|^quote-|^cite-|^rf|^tcl$|^trans-|^checktrans|^col\d?(-u)?$|^der\d|^rel\d|^top\d|^mid\d|^bottom$|^der-top|^rel-top|^ws |-noun$|-verb$|-adj$|-adv$|-pron$|-IPA$|-pr$|-head$|^Q$/.test(name)) return ''
  return ''
}

/** Wikitext (one line or a paragraph) as readable text. */
function render(text) {
  let s = text
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<<([^<>]*)>>/g, '⟪$1⟫')
    .replace(/<ref[^>/]*\/>/g, '')
    .replace(/<ref[^>]*>[\s\S]*?(<\/ref>|$)/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\[\[(?:File|Image|Category|[a-z-]{2,10}):[^\]]*\]\]/gi, (m) => (/^\[\[(w|wikipedia|s|wikt):/i.test(m) ? m : ''))
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1')
  for (let i = 0; i < 20 && /\{\{/.test(s); i++) {
    const next = s.replace(/\{\{([^{}]*)\}\}/g, (_, body) => template(body))
    if (next === s) break
    s = next
  }
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1').replace(/⟪([^⟫]*)⟫/g, (_, x) => x.replace(/^[^/]+\//, ''))
  s = s.replace(/\[https?:\S+ ([^\]]*)\]/g, '$1').replace(/'''?/g, '').replace(/\{\{|\}\}/g, '')
  return s.replace(/&nbsp;/g, ' ').replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').trim()
}

// {{ety|en|:bor|fr:Bombardier}} / {{etymon|de|:inh|gmh:be<ety:inh<goh:bi->>}}: the first etymon of each step.
const VERB = { inh: 'inherited', der: 'derived', bor: 'borrowed', lbor: 'borrowed', cal: 'calque', af: '', com: '' }
function etyTerms(pos) {
  const out = []
  let verb = null
  for (const p of pos.slice(1)) {
    if (p.startsWith(':')) {
      verb = VERB[p.slice(1)] ?? p.slice(1)
      continue
    }
    const m = p.match(/^([a-zA-Z-]+):([^<]+)/)
    if (m) out.push({ code: m[1], term: m[2].trim(), verb })
  }
  return out
}

const MAX_SENSES = 25
const MAX_SENSE = 300
const SEE = /^\{\{(ja-see|ja-see-kango|zh-see)\|/

/** A page's wikitext -> [{ lang, etymology: text | null, parts: [{ pos, senses: [text] }] }]. */
export function parsePage(wikitext) {
  const sections = []
  let sec = null
  let part = null
  let etym = null // the lines of the section's first etymology, while it is read
  const endEtym = () => {
    if (etym && sec && !sec.etymology) sec.etymology = render(etym.join(' ')).slice(0, 300) || null
    etym = null
  }
  for (const line of wikitext.split('\n')) {
    const l2 = line.match(/^==\s*([^=].*?)\s*==\s*$/)
    if (l2) {
      endEtym()
      sec = { lang: l2[1], etymology: null, parts: [] }
      sections.push(sec)
      part = null
      continue
    }
    if (!sec) continue
    const h = line.match(/^(={3,})\s*(.+?)\s*\1\s*$/)
    if (h) {
      endEtym()
      part = null
      if (/^Etymology\b/i.test(h[2])) etym = []
      else if (!NOT_POS.test(h[2])) sec.parts.push((part = { pos: h[2], senses: [] }))
      continue
    }
    if (etym) {
      if (line.trim() && !/^\s*(\{\{(wikipedia|wp|was wotd|root|PIE root|multiple images|swp|commons|etystub|rfe)\b[^}]*\}\}\s*)+$/i.test(line) && !/^\[\[(File|Image):/i.test(line) && !/^[*:]/.test(line)) etym.push(line)
      continue
    }
    // A "see" line (ja-see) stands for the senses of the spelling it points to.
    if (!part && SEE.test(line)) sec.parts.push((part = { pos: 'see', senses: [] }))
    if (!part || /^#+\s*[:*]/.test(line) || !(/^#/.test(line) || SEE.test(line)) || part.senses.length >= MAX_SENSES) continue
    const t = render(line.replace(/^#+\s*/, ''))
    if (t) part.senses.push(t.length > MAX_SENSE ? t.slice(0, MAX_SENSE) + '…' : t)
  }
  endEtym()
  for (const s of sections) s.parts = s.parts.filter((p) => p.senses.length)
  return sections
}
