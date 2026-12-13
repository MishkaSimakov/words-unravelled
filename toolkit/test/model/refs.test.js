import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orderedRefs, refPage, refsMissing, refUrlValid } from '../../src/model/refs.js'

test('refUrlValid takes an https address on the source host only', () => {
  assert.ok(refUrlValid('wikipedia', 'https://en.wikipedia.org/wiki/London'))
  assert.ok(!refUrlValid('wikipedia', 'http://en.wikipedia.org/wiki/London'))
  assert.ok(!refUrlValid('wikipedia', 'https://en.wiktionary.org/wiki/London'))
  assert.ok(!refUrlValid('wikipedia', 'https://en.wikipedia.org/'))
  assert.ok(!refUrlValid('wikipedia', 'https://en.wikipedia.org/wiki/New York'))
  assert.ok(!refUrlValid('oed', 'https://www.oed.com/dictionary/word'))
})

test('refPage reads the page and section of an address', () => {
  assert.deepEqual(refPage('https://en.wiktionary.org/wiki/λόγος#Ancient_Greek'), { title: 'λόγος', section: 'Ancient Greek' })
  assert.deepEqual(refPage('https://en.wikipedia.org/wiki/Thomas_Young_(scientist)'), { title: 'Thomas Young (scientist)', section: null })
  assert.deepEqual(refPage('https://www.etymonline.com/word/humble%20pie'), { title: 'humble pie', section: null })
  assert.deepEqual(refPage('https://en.wikipedia.org/wiki/100%_bad'), { title: '100% bad', section: null }, 'malformed escapes stay as they are')
})

test('orderedRefs keeps the sources in order; refsMissing lists those not looked up', () => {
  assert.deepEqual(Object.keys(orderedRefs({ etymonline: null, wiktionary: null })), ['wiktionary', 'etymonline'])
  assert.deepEqual(refsMissing({ refs: { wikipedia: null } }), ['wiktionary', 'etymonline'])
  assert.deepEqual(refsMissing({}), ['wiktionary', 'wikipedia', 'etymonline'])
})
