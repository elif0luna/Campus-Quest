import type { GeoSearchResult } from '../../shared/types.js'
import { config } from './config.js'
import { getDb } from './db/index.js'

const ATTRIBUTION = '© OpenStreetMap contributors'
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MIN_INTERVAL_MS = 1000

const memoryCache = new Map<string, { value: GeoSearchResult[]; expiresAt: number }>()
let lastRequestAt = 0
let throttleChain: Promise<void> = Promise.resolve()

export function resetGeoCaches(): void {
  memoryCache.clear()
  lastRequestAt = 0
}

export function getGeoLastRequestAt(): number {
  return lastRequestAt
}

async function waitForThrottle(): Promise<void> {
  const next = throttleChain.then(async () => {
    const elapsed = Date.now() - lastRequestAt
    if (lastRequestAt > 0 && elapsed < MIN_INTERVAL_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_INTERVAL_MS - elapsed))
    }
    lastRequestAt = Date.now()
  })
  throttleChain = next.catch(() => {})
  return next
}

function readCache(key: string): GeoSearchResult[] | null {
  const mem = memoryCache.get(key)
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value
  }
  const db = getDb()
  const row = db
    .prepare('SELECT response_json, expires_at FROM geo_cache WHERE cache_key = ?')
    .get(key) as { response_json: string; expires_at: string } | undefined
  if (!row) return null
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM geo_cache WHERE cache_key = ?').run(key)
    return null
  }
  const parsed = JSON.parse(row.response_json) as GeoSearchResult[]
  memoryCache.set(key, { value: parsed, expiresAt: new Date(row.expires_at).getTime() })
  return parsed
}

function writeCache(key: string, value: GeoSearchResult[]): void {
  const expMs = Date.now() + CACHE_TTL_MS
  const expIso = new Date(expMs).toISOString()
  memoryCache.set(key, { value, expiresAt: expMs })
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO geo_cache (cache_key, response_json, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(key, JSON.stringify(value), expIso, new Date().toISOString())
}

interface NominatimAddress {
  state?: string
  city?: string
  town?: string
  village?: string
  county?: string
  suburb?: string
  neighbourhood?: string
  road?: string
}

interface NominatimItem {
  display_name?: string
  lat?: string
  lon?: string
  address?: NominatimAddress
}

function mapItem(item: NominatimItem): GeoSearchResult {
  const addr = item.address || {}
  return {
    displayName: item.display_name || '',
    state: addr.state,
    city: addr.city || addr.town || addr.village || addr.county,
    area: addr.suburb || addr.neighbourhood || addr.road,
    lat: Number(item.lat),
    lng: Number(item.lon),
    attribution: ATTRIBUTION,
  }
}

export async function geoSearch(
  query: string,
  fetchFn: typeof fetch = fetch,
): Promise<GeoSearchResult[]> {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return []
  const cacheKey = `search:${config.geocoderProvider}:${normalized}`
  const cached = readCache(cacheKey)
  if (cached) return cached

  await waitForThrottle()

  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query.trim())
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', '5')
  url.searchParams.set('countrycodes', 'in')
  url.searchParams.set('accept-language', 'en')

  const res = await fetchFn(url.toString(), {
    headers: {
      'User-Agent': config.nominatimUserAgent,
      'Accept-Language': 'en',
    },
  })
  if (!res.ok) {
    throw new Error(`Geocoder error (${res.status})`)
  }
  const data = (await res.json()) as NominatimItem[]
  const results = Array.isArray(data) ? data.map(mapItem) : []
  writeCache(cacheKey, results)
  return results
}

export async function geoReverse(
  lat: number,
  lng: number,
  fetchFn: typeof fetch = fetch,
): Promise<GeoSearchResult | null> {
  // Round cache key to 4 decimals (~11m) to improve cache hits without storing raw user traces
  const cacheKey = `reverse:${config.geocoderProvider}:${lat.toFixed(4)}:${lng.toFixed(4)}`
  const cached = readCache(cacheKey)
  if (cached) return cached[0] ?? null

  await waitForThrottle()

  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lng))
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('accept-language', 'en')

  const res = await fetchFn(url.toString(), {
    headers: {
      'User-Agent': config.nominatimUserAgent,
      'Accept-Language': 'en',
    },
  })
  if (!res.ok) {
    throw new Error(`Reverse geocoder error (${res.status})`)
  }
  const data = (await res.json()) as NominatimItem
  const mapped = data ? [mapItem(data)] : []
  writeCache(cacheKey, mapped)
  return mapped[0] ?? null
}
