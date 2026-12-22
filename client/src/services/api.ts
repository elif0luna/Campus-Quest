import type {
  AuditVerifyResult,
  CoordinatorDashboardData,
  CoordinatorGiftView,
  CouponView,
  DineoutBooking,
  DineoutRestaurant,
  DineoutSlot,
  GeoSearchResult,
  GiverGiftView,
  InvitePreview,
  ProgressData,
  PublicStaffOption,
  Quest,
  Reward,
  Role,
  SessionUser,
  StaffRosterEntry,
  Submission,
} from '../../../shared/types'

export const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: isFormData
      ? init?.headers
      : {
          'Content-Type': 'application/json',
          ...(init?.headers || {}),
        },
    ...init,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || data.reason || `Request failed (${res.status})`) as Error & {
      status?: number
      code?: string
    }
    err.status = res.status
    err.code = data.code
    throw err
  }
  return data as T
}

export type QuestWithStatus = Quest & {
  mySubmissionStatus?: 'pending' | 'approved' | 'rejected' | null
}

export type PendingSubmissionItem = Submission & {
  questName: string
  studentName: string
}

export const api = {
  resetDemo: () => request<{ ok: boolean }>('/reset', { method: 'POST' }),

  me: () => request<{ user: SessionUser }>('/auth/me'),
  login: (payload: {
    role: Role
    identifier: string
    otp: string
    registrationId?: string
    name?: string
  }) => request<{ user: SessionUser }>('/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),

  startSwiggyOAuth: (redirect = '/dineout') =>
    request<{ authorizationUrl: string; state: string }>(
      `/swiggy/oauth/start?redirect=${encodeURIComponent(redirect)}`,
    ),

  getQuests: () => request<QuestWithStatus[]>('/quests'),
  createQuest: (payload: {
    name: string
    description: string
    expectedActions: string[]
    requirements: string
    requiresSpend: boolean
  }) => request<Quest>('/quests', { method: 'POST', body: JSON.stringify(payload) }),

  submitProof: (formData: FormData) =>
    request<Submission>('/submissions', { method: 'POST', body: formData }),
  getMySubmissions: () => request<Submission[]>('/submissions/mine'),
  getPendingSubmissions: () => request<PendingSubmissionItem[]>('/submissions/pending'),
  reviewSubmission: (id: string, status: 'approved' | 'rejected') =>
    request<{ submission: Submission; unlockedRewards: Array<{ id: string; milestone: number }> }>(
      `/submissions/${id}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    ),

  getStaffRoster: () => request<PublicStaffOption[]>('/staff/roster'),
  getMyStaffRequests: () => request<StaffRosterEntry[]>('/staff/mine'),
  getStaffManage: () => request<StaffRosterEntry[]>('/staff/manage'),
  addStaff: (payload: { name: string; role: string; phone: string; questId?: string }) =>
    request<StaffRosterEntry>('/staff', { method: 'POST', body: JSON.stringify(payload) }),
  reviewStaff: (id: string, status: 'active' | 'rejected') =>
    request<{ ok: boolean; id: string; status: string }>(`/staff/${id}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getProgress: () => request<ProgressData>('/progress'),
  getCoordinatorDashboard: () => request<CoordinatorDashboardData>('/coordinator/dashboard'),

  getRewards: () => request<Reward[]>('/rewards'),
  keepReward: (rewardId: string, choiceType: 'FOOD' | 'DINEOUT' | 'INSTAMART' | 'EVENTS') =>
    request<{ reward: Reward; coupon: CouponView; rawCode: string }>(`/rewards/${rewardId}/keep`, {
      method: 'POST',
      body: JSON.stringify({ choiceType }),
    }),
  giftReward: (
    rewardId: string,
    payload: { choiceType: 'FOOD' | 'DINEOUT' | 'INSTAMART'; mode: 'named' | 'pool'; staffId?: string },
  ) =>
    request<{ reward: Reward; gift: { id: string; status: string; inviteLink?: string } }>(
      `/rewards/${rewardId}/gift`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  getMyGifts: () => request<GiverGiftView[]>('/gifts/mine'),
  getGiftsOverview: () => request<CoordinatorGiftView[]>('/gifts/overview'),
  rotatePool: () =>
    request<{ assigned: number; remainingPooled: number }>('/gifts/rotate-pool', { method: 'POST' }),

  getDemoInviteToken: () => request<{ token: string | null }>('/invites/demo-token'),
  getInvite: (token: string) => request<InvitePreview>(`/invites/${encodeURIComponent(token)}`),
  verifyInvitePhone: (token: string, phone: string) =>
    request<{ ok: boolean; phoneVerified: boolean }>(
      `/invites/${encodeURIComponent(token)}/verify-phone`,
      { method: 'POST', body: JSON.stringify({ phone }) },
    ),
  startInviteSwiggyAuth: (token: string, otp?: string) =>
    request<{ ok: boolean; authorizationUrl?: string; swiggyLinked?: boolean; message?: string }>(
      `/invites/${encodeURIComponent(token)}/swiggy-auth`,
      { method: 'POST', body: JSON.stringify(otp ? { otp } : {}) },
    ),
  claimInvite: (token: string) =>
    request<{ ok: boolean; coupon: CouponView; rawCode: string }>(
      `/invites/${encodeURIComponent(token)}/claim`,
      { method: 'POST' },
    ),

  getCoupons: () => request<CouponView[]>('/coupons'),
  validateCoupon: (code: string) =>
    request<{ valid: boolean; reason?: string; coupon?: CouponView }>('/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  redeemCoupon: (code: string) =>
    request<{ ok: boolean; reason?: string; coupon?: CouponView }>('/coupons/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  geoSearch: (q: string) =>
    request<{ results: GeoSearchResult[]; attribution: string }>(
      `/geo/search?q=${encodeURIComponent(q)}`,
    ),
  geoReverse: (lat: number, lng: number) =>
    request<{ result: GeoSearchResult | null; attribution: string }>(
      `/geo/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`,
    ),

  verifyDineoutCoupon: (code: string) =>
    request<{ bookingSessionId: string; coupon: CouponView; expiresAt: string }>(
      '/dineout/verify-coupon',
      { method: 'POST', body: JSON.stringify({ code }) },
    ),
  searchDineout: (params: { query: string; lat: number; lng: number; offset?: number }) => {
    const qs = new URLSearchParams({
      q: params.query,
      lat: String(params.lat),
      lng: String(params.lng),
    })
    if (params.offset !== undefined) qs.set('offset', String(params.offset))
    return request<{ restaurants: DineoutRestaurant[]; nextOffset?: number }>(`/dineout/search?${qs.toString()}`)
  },
  getRestaurantDetails: (id: string, lat?: number, lng?: number) => {
    const qs = new URLSearchParams()
    if (lat !== undefined) qs.set('lat', String(lat))
    if (lng !== undefined) qs.set('lng', String(lng))
    return request<DineoutRestaurant & { slots: DineoutSlot[] }>(
      `/dineout/restaurants/${encodeURIComponent(id)}?${qs.toString()}`,
    )
  },
  bookTable: (payload: {
    bookingSessionId: string
    restaurantId: string
    slotId: string
    itemId: string
    reservationTime: string
    date: string
    time: string
    partySize: number
    customerName: string
    customerPhone: string
    latitude: number
    longitude: number
  }) => request<DineoutBooking>('/dineout/book', { method: 'POST', body: JSON.stringify(payload) }),
  getBookings: () => request<DineoutBooking[]>('/dineout/bookings'),

  verifyAuditChain: () => request<AuditVerifyResult>('/audit/verify'),
}
