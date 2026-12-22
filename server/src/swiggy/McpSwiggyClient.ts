import crypto from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationFull, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { DineoutBooking, DineoutRestaurant, DineoutSlot } from '../../../shared/types.js'
import { config } from '../config.js'
import { decryptToken, encryptToken, hashOpaque } from '../crypto.js'
import { getDb } from '../db/index.js'
import { SwiggyApiError, SwiggyAuthRequiredError, type SwiggyClient } from './types.js'

const SWIGGY_METADATA = {
  issuer: config.swiggyMcpBaseUrl,
  authorization_endpoint: `${config.swiggyMcpBaseUrl}/auth/authorize`,
  token_endpoint: `${config.swiggyMcpBaseUrl}/auth/token`,
  registration_endpoint: `${config.swiggyMcpBaseUrl}/auth/register`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['mcp:tools'],
}

interface SwiggyLinkRow {
  user_id: string
  access_token_enc: string | null
  refresh_token_enc: string | null
  client_info_enc: string | null
  code_verifier_enc: string | null
  expires_at: string | null
  swiggy_ref_hash: string | null
  updated_at: string
}

export async function beginSwiggyOAuth(params: {
  subjectId: string
  purpose: 'connect' | 'claim'
  inviteJti?: string
  redirectAfter: string
}): Promise<{ authorizationUrl: string; state: string }> {
  const db = getDb()
  const existing = db
    .prepare('SELECT client_info_enc FROM swiggy_links WHERE user_id = ?')
    .get(params.subjectId) as { client_info_enc: string | null } | undefined

  let clientInfo: OAuthClientInformationFull | undefined
  if (existing?.client_info_enc) {
    clientInfo = JSON.parse(decryptToken(existing.client_info_enc)) as OAuthClientInformationFull
  } else {
    clientInfo = await registerClient(config.swiggyMcpBaseUrl, {
      metadata: SWIGGY_METADATA,
      clientMetadata: {
        redirect_uris: [config.swiggyOauthRedirectUri],
        client_name: 'Swiggy Campus Quests',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'mcp:tools',
      },
    })
    db.prepare(
      `INSERT INTO swiggy_links (user_id, client_info_enc, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET client_info_enc = excluded.client_info_enc, updated_at = excluded.updated_at`,
    ).run(params.subjectId, encryptToken(JSON.stringify(clientInfo)), new Date().toISOString())
  }

  const state = crypto.randomBytes(24).toString('base64url')
  const { authorizationUrl, codeVerifier } = await startAuthorization(config.swiggyMcpBaseUrl, {
    metadata: SWIGGY_METADATA,
    clientInformation: clientInfo,
    redirectUrl: config.swiggyOauthRedirectUri,
    scope: 'mcp:tools',
    state,
  })

  const now = new Date()
  const exp = new Date(now.getTime() + 10 * 60 * 1000).toISOString()
  db.prepare(
    `INSERT INTO oauth_states (state, subject_id, purpose, invite_jti, code_verifier_enc, redirect_after, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    state,
    params.subjectId,
    params.purpose,
    params.inviteJti ?? null,
    encryptToken(codeVerifier),
    params.redirectAfter,
    exp,
    now.toISOString(),
  )

  return { authorizationUrl: authorizationUrl.toString(), state }
}

export async function completeSwiggyOAuth(params: {
  code: string
  state: string
}): Promise<{ subjectId: string; purpose: 'connect' | 'claim'; inviteJti: string | null; redirectAfter: string }> {
  const db = getDb()
  const now = new Date().toISOString()
  const stateRow = db
    .prepare('SELECT * FROM oauth_states WHERE state = ? AND expires_at > ?')
    .get(params.state, now) as
    | {
        state: string
        subject_id: string
        purpose: 'connect' | 'claim'
        invite_jti: string | null
        code_verifier_enc: string
        redirect_after: string
      }
    | undefined

  if (!stateRow) {
    throw new SwiggyAuthRequiredError('Invalid or expired OAuth state')
  }
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(params.state)

  const linkRow = db
    .prepare('SELECT client_info_enc FROM swiggy_links WHERE user_id = ?')
    .get(stateRow.subject_id) as { client_info_enc: string | null } | undefined
  if (!linkRow?.client_info_enc) {
    throw new SwiggyAuthRequiredError('OAuth client registration missing; please retry')
  }

  const clientInfo = JSON.parse(decryptToken(linkRow.client_info_enc)) as OAuthClientInformationFull
  const codeVerifier = decryptToken(stateRow.code_verifier_enc)

  const tokens = await exchangeAuthorization(config.swiggyMcpBaseUrl, {
    metadata: SWIGGY_METADATA,
    clientInformation: clientInfo,
    authorizationCode: params.code,
    codeVerifier,
    redirectUri: config.swiggyOauthRedirectUri,
  })

  saveTokens(stateRow.subject_id, tokens)

  if (stateRow.purpose === 'claim' && stateRow.invite_jti) {
    db.prepare('UPDATE invites SET swiggy_linked = 1 WHERE jti = ?').run(stateRow.invite_jti)
    db.prepare('UPDATE staff_roster SET swiggy_linked = 1 WHERE id = ?').run(stateRow.subject_id)
  }

  return {
    subjectId: stateRow.subject_id,
    purpose: stateRow.purpose,
    inviteJti: stateRow.invite_jti,
    redirectAfter: stateRow.redirect_after,
  }
}

function saveTokens(userId: string, tokens: OAuthTokens): void {
  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
    : null
  // Store only a hash derived from opaque token metadata — never store raw Swiggy user/session IDs
  const refHash = hashOpaque(`${userId}:${tokens.access_token.slice(0, 12)}`)
  getDb()
    .prepare(
      `INSERT INTO swiggy_links (user_id, access_token_enc, refresh_token_enc, expires_at, swiggy_ref_hash, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         access_token_enc = excluded.access_token_enc,
         refresh_token_enc = COALESCE(excluded.refresh_token_enc, swiggy_links.refresh_token_enc),
         expires_at = excluded.expires_at,
         swiggy_ref_hash = excluded.swiggy_ref_hash,
         updated_at = excluded.updated_at`,
    )
    .run(
      userId,
      encryptToken(tokens.access_token),
      tokens.refresh_token ? encryptToken(tokens.refresh_token) : null,
      expiresAt,
      refHash,
      new Date().toISOString(),
    )
}

async function getValidAccessToken(userId: string, forceRefresh = false): Promise<string> {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM swiggy_links WHERE user_id = ?')
    .get(userId) as SwiggyLinkRow | undefined

  if (!row || !row.access_token_enc) {
    throw new SwiggyAuthRequiredError()
  }

  const msLeft = row.expires_at ? new Date(row.expires_at).getTime() - Date.now() : Infinity
  const needsRefresh = forceRefresh || msLeft <= 60_000

  if (needsRefresh) {
    if (!row.refresh_token_enc || !row.client_info_enc) {
      throw new SwiggyAuthRequiredError('Swiggy session expired. Please reconnect.')
    }
    const clientInfo = JSON.parse(decryptToken(row.client_info_enc)) as OAuthClientInformationFull
    const refreshToken = decryptToken(row.refresh_token_enc)
    const renewed = await refreshAuthorization(config.swiggyMcpBaseUrl, {
      metadata: SWIGGY_METADATA,
      clientInformation: clientInfo,
      refreshToken,
    })
    saveTokens(userId, renewed)
    return renewed.access_token
  }

  return decryptToken(row.access_token_enc)
}

function getStructured<T>(result: unknown): T {
  const res = result as {
    isError?: boolean
    structuredContent?: T
    content?: Array<{ type?: string; text?: string }>
  }
  if (res?.isError) {
    const msg = res.content?.find((c) => c.type === 'text')?.text || 'Swiggy tool returned an error'
    throw new SwiggyApiError(msg, 502)
  }
  if (res?.structuredContent !== undefined) {
    return res.structuredContent
  }
  throw new SwiggyApiError('Swiggy MCP response missing structuredContent', 502)
}

/**
 * Real Swiggy Dineout MCP client using @modelcontextprotocol/sdk Streamable HTTP.
 * No mock fallback, no silent degrade.
 */
export class McpSwiggyClient implements SwiggyClient {
  private readonly dineoutEndpoint = `${config.swiggyMcpBaseUrl}/dineout`

  private async callTool<T>(
    userId: string,
    name: string,
    args: Record<string, unknown>,
    opts: { allowRefresh?: boolean; allowRateRetry?: boolean } = {},
  ): Promise<T> {
    const allowRefresh = opts.allowRefresh ?? true
    const allowRateRetry = opts.allowRateRetry ?? true
    const token = await getValidAccessToken(userId, false)

    const client = new Client({ name: 'swiggy-campus-quests', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(this.dineoutEndpoint), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    })

    try {
      await client.connect(transport)
      const result = await client.callTool({ name, arguments: args })
      return getStructured<T>(result)
    } catch (err) {
      const status =
        typeof (err as { code?: number })?.code === 'number'
          ? (err as { code: number }).code
          : /419/.test(String(err))
            ? 419
            : /401/.test(String(err))
              ? 401
              : /429/.test(String(err))
                ? 429
                : /5\d\d/.test(String(err))
                  ? 502
                  : undefined

      if (status === 419) {
        getDb()
          .prepare('UPDATE swiggy_links SET access_token_enc = NULL, refresh_token_enc = NULL WHERE user_id = ?')
          .run(userId)
        throw new SwiggyAuthRequiredError('Swiggy session expired (419). Please reconnect.')
      }
      if (status === 401 && allowRefresh) {
        await getValidAccessToken(userId, true)
        return this.callTool<T>(userId, name, args, { allowRefresh: false, allowRateRetry })
      }
      if (status === 401) {
        throw new SwiggyAuthRequiredError('Swiggy authentication required. Please reconnect.')
      }
      if (status === 429 && allowRateRetry) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        return this.callTool<T>(userId, name, args, { allowRefresh, allowRateRetry: false })
      }
      if (err instanceof SwiggyApiError || err instanceof SwiggyAuthRequiredError) {
        throw err
      }
      throw new SwiggyApiError(err instanceof Error ? err.message : 'Swiggy MCP call failed', status)
    } finally {
      await client.close().catch(() => {})
    }
  }

  async searchDineout(params: {
    userId: string
    query: string
    latitude: number
    longitude: number
    offset?: number
  }): Promise<{ restaurants: DineoutRestaurant[]; nextOffset?: number }> {
    const data = await this.callTool<Record<string, unknown>>(params.userId, 'search_restaurants_dineout', {
      query: params.query,
      latitude: params.latitude,
      longitude: params.longitude,
      ...(params.offset !== undefined ? { offset: params.offset } : {}),
    })

    const rawList = Array.isArray(data?.restaurants)
      ? (data.restaurants as Array<Record<string, unknown>>)
      : Array.isArray(data?.items)
        ? (data.items as Array<Record<string, unknown>>)
        : []

    const restaurants: DineoutRestaurant[] = rawList.map((item) => ({
      id: String(item.restaurantId ?? item.id ?? ''),
      name: String(item.name ?? 'Restaurant'),
      cuisines: Array.isArray(item.cuisines)
        ? item.cuisines.map(String)
        : typeof item.cuisine === 'string'
          ? [item.cuisine]
          : [],
      locality: String(item.locality ?? item.area ?? ''),
      distanceKm: typeof item.distanceKm === 'number' ? item.distanceKm : undefined,
      rating: Number(item.rating ?? 0),
      costForTwo: Number(item.costForTwo ?? 0),
      deals: Array.isArray(item.deals)
        ? item.deals.map((d) => (typeof d === 'string' ? d : String((d as Record<string, unknown>)?.title ?? '')))
        : [],
      slots: [],
    }))

    const nextOffset = typeof data?.nextOffset === 'number' ? data.nextOffset : undefined
    return { restaurants, nextOffset }
  }

  async getRestaurantDetails(params: {
    userId: string
    restaurantId: string
    latitude?: number
    longitude?: number
  }): Promise<DineoutRestaurant> {
    const data = await this.callTool<Record<string, unknown>>(params.userId, 'get_restaurant_details', {
      restaurantId: params.restaurantId,
      ...(params.latitude !== undefined ? { latitude: params.latitude } : {}),
      ...(params.longitude !== undefined ? { longitude: params.longitude } : {}),
    })
    return {
      id: String(data.restaurantId ?? data.id ?? params.restaurantId),
      name: String(data.name ?? 'Restaurant'),
      cuisines: Array.isArray(data.cuisines) ? data.cuisines.map(String) : [],
      locality: String(data.locality ?? ''),
      rating: Number(data.rating ?? 0),
      costForTwo: Number(data.costForTwo ?? 0),
      deals: Array.isArray(data.deals)
        ? data.deals.map((d) => (typeof d === 'string' ? d : String((d as Record<string, unknown>)?.title ?? '')))
        : [],
      slots: [],
    }
  }

  async getSlots(params: {
    userId: string
    restaurantId: string
    date?: string
    latitude?: number
    longitude?: number
  }): Promise<DineoutSlot[]> {
    // Use local YYYY-MM-DD date as required by Swiggy MCP
    const date = params.date || new Date().toLocaleDateString('en-CA')
    const data = await this.callTool<Record<string, unknown>>(params.userId, 'get_available_slots', {
      restaurantId: params.restaurantId,
      date,
      ...(params.latitude !== undefined ? { latitude: params.latitude } : {}),
      ...(params.longitude !== undefined ? { longitude: params.longitude } : {}),
    })

    const rawSlots = Array.isArray(data?.slots)
      ? (data.slots as Array<Record<string, unknown>>)
      : Array.isArray(data?.availableSlots)
        ? (data.availableSlots as Array<Record<string, unknown>>)
        : []

    return rawSlots.map((s) => ({
      slotId: String(s.slotId ?? ''),
      itemId: String(s.itemId ?? ''),
      date: String(s.date ?? String(s.reservationTime ?? '').slice(0, 10)),
      time: String(s.time ?? String(s.reservationTime ?? '').slice(11, 16)),
      reservationTime: String(s.reservationTime ?? ''),
      requiresPayment: Boolean(s.requiresPayment || s.isPaid),
      dealTitle: typeof s.dealTitle === 'string' ? s.dealTitle : undefined,
    }))
  }

  async bookTable(params: {
    userId: string
    restaurantId: string
    slotId: string
    itemId: string
    reservationTime: string
    date: string
    time: string
    partySize: number
    customerName: string
    customerPhone: string
    customerPhoneMasked: string
    couponMasked?: string
    latitude: number
    longitude: number
  }): Promise<DineoutBooking> {
    // Non-idempotent: never auto-retry
    const data = await this.callTool<Record<string, unknown>>(
      params.userId,
      'book_table',
      {
        restaurantId: params.restaurantId,
        slotId: params.slotId,
        itemId: params.itemId,
        reservationTime: params.reservationTime,
        guestCount: params.partySize,
        latitude: params.latitude,
        longitude: params.longitude,
      },
      { allowRefresh: false, allowRateRetry: false },
    )

    return {
      bookingId: String(data.orderId ?? data.bookingId ?? ''),
      restaurantName: String(data.restaurantName ?? params.restaurantId),
      slot: `${params.date} ${params.time}`,
      partySize: params.partySize,
      customerPhoneMasked: params.customerPhoneMasked,
      couponMasked: params.couponMasked,
      status: 'confirmed',
      source: 'mcp',
      createdAt: new Date().toISOString(),
    }
  }

  async getBookingStatus(params: {
    userId: string
    bookingId: string
  }): Promise<{ bookingId: string; status: string }> {
    const data = await this.callTool<Record<string, unknown>>(params.userId, 'get_booking_status', {
      orderId: params.bookingId,
    })
    return {
      bookingId: params.bookingId,
      status: String(data.status ?? 'pending'),
    }
  }
}
