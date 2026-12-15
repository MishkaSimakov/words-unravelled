// Fetching pages and API answers for the reference sources: one request at a time, at most
// one every PACE ms to the same host, retried when the server is busy (HTTP 429 or 5xx, after
// the pause it asks for) or the connection fails.
//
// Wikimedia allows 200 requests a minute to clients whose User-Agent says how to reach their
// author, and 10 to the rest (mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).

const USER_AGENT = process.env.REFS_USER_AGENT || 'WordhoardRefs/0.1 (https://github.com/MishkaSimakov/words-unravelled) Node.js'
const PACE = 400 // ms: 150 requests a minute
const TRIES = 6

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const last = new Map() // host -> when the last request to it started

async function paced(url) {
  const host = new URL(url).host
  const wait = (last.get(host) ?? 0) + PACE - Date.now()
  if (wait > 0) await sleep(wait)
  last.set(host, Date.now())
  return fetch(url, { headers: { 'user-agent': USER_AGENT } })
}

// REFS_OFFLINE=1 (for the pipeline's tests): no requests; every page is missing.
const OFFLINE = Boolean(process.env.REFS_OFFLINE)

/** The response to a GET of `url`, after retries; throws if it still fails. */
export async function get(url) {
  if (OFFLINE) return new Response(url.includes('api.php') ? '{"batchcomplete":true,"query":{}}' : '', { status: 200 })
  for (let attempt = 1; ; attempt++) {
    let failure, pause
    try {
      const res = await paced(url)
      if (res.ok) return res
      failure = `HTTP ${res.status}`
      if (res.status !== 429 && res.status < 500) throw new Error(`GET ${url}: ${failure}`)
      pause = Number(res.headers.get('retry-after')) * 1000
    } catch (error) {
      if (error.message.startsWith('GET ')) throw error
      failure = error.message
    }
    if (attempt >= TRIES) throw new Error(`GET ${url}: ${failure} (after ${TRIES} tries)`)
    await sleep(pause > 0 ? pause : 2 ** attempt * 1000)
  }
}

export const getJson = async (url) => (await get(url)).json()
export const getText = async (url) => (await get(url)).text()
