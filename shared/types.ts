export type Role = 'STUDENT' | 'STAFF' | 'COORDINATOR'

export interface SessionUser {
  id: string
  role: Role
  name: string
  email?: string
  phoneLast2?: string
  registrationId?: string
  swiggyLinked?: boolean
}

export type QuestStatus = 'open' | 'closed'

export interface Quest {
  id: string
  name: string
  description: string
  expectedActions: string[]
  requirements: string
  coordinatorId: string
  coordinatorName: string
  coordinatorEmail: string
  requiresSpend: boolean
  status: QuestStatus
  createdAt: string
}

export type SubmissionStatus = 'pending' | 'approved' | 'rejected'

export interface Submission {
  id: string
  questId: string
  studentId: string
  proofFile: string
  note: string
  status: SubmissionStatus
  reviewedBy?: string
  reviewedAt: string | null
}

export type StaffRosterStatus = 'pending' | 'active' | 'rejected'

export interface StaffRosterEntry {
  id: string
  name: string
  role: string
  phoneLast2: string
  status: StaffRosterStatus
  addedBy?: string | null
  addedByRole?: Role | null
  approvedBy?: string | null
  questId?: string | null
  questName?: string | null
  swiggyLinked: boolean
  createdAt: string
}

export interface PublicStaffOption {
  id: string
  name: string
  role: string
}

export type CouponType = 'FOOD' | 'DINEOUT' | 'INSTAMART' | 'EVENTS' | 'GIFT' | 'PARTNER_BONUS'
export type CouponStatus = 'issued' | 'locked' | 'redeemed' | 'expired'

export interface Reward {
  id: string
  ownerId: string
  ownerRole: 'STUDENT' | 'COORDINATOR'
  milestone: number
  status: 'unlocked' | 'kept' | 'gifted'
  choiceType?: CouponType
  unlockedAt: string
}

export interface CouponView {
  id: string
  maskedCode: string
  type: CouponType
  value: string
  ownerId: string
  status: CouponStatus
  expiresAt: string
  sourceRewardId: string
  simulated: true
}

export interface IssuedCouponResult {
  coupon: CouponView
  rawCode: string
}

export interface CoordinatorGiftView {
  id: string
  staffId: string | null
  staffName: string
  staffRole: string
  mode: 'named' | 'pool'
  status: 'pooled' | 'invited' | 'claimed'
  createdAt: string
  claimedAt: string | null
}

export interface GiverGiftView {
  id: string
  rewardId: string
  staffName: string
  staffRole: string
  mode: 'named' | 'pool'
  status: 'pooled' | 'invited' | 'claimed'
  inviteLink?: string
  bonusIssued: boolean
  createdAt: string
}

export interface InvitePreview {
  valid: boolean
  giftType: CouponType
  staffRole: string
  staffPhoneLast2: string
  phoneVerified: boolean
  swiggyLinked: boolean
  swiggyMode: 'mcp' | 'mock'
  status: 'invited' | 'claimed'
  message: string
}

export interface ProgressData {
  approvedCount: number
  questRewardEvery: number
  currentCycleCount: number
  nextRewardAt: number
  rewardsEarned: number
  milestones: number[]
}

export interface CoordinatorDashboardData {
  engagementCount: number
  coordRewardEvery: number
  rewardsEarned: number
  nextRewardAt: number
  questStats: Array<{
    questId: string
    questName: string
    approvedSubmissions: number
    distinctStudents: number
  }>
}

export interface DineoutSlot {
  slotId: string
  itemId: string
  date: string
  time: string
  reservationTime: string
  requiresPayment?: boolean
  dealTitle?: string
}

export interface DineoutRestaurant {
  id: string
  name: string
  cuisines: string[]
  locality: string
  latitude?: number
  longitude?: number
  distanceKm?: number
  rating: number
  costForTwo: number
  deals: string[]
  slots: DineoutSlot[]
}

export interface DineoutBooking {
  bookingId: string
  restaurantName: string
  slot: string
  partySize: number
  customerPhoneMasked: string
  couponMasked?: string
  status: 'confirmed' | 'pending' | 'failed'
  source: 'mock' | 'mcp'
  createdAt: string
}

export interface AuditVerifyResult {
  valid: boolean
  count: number
  brokenAt?: number
}

export interface GeoSearchResult {
  displayName: string
  state?: string
  city?: string
  area?: string
  lat: number
  lng: number
  attribution: string
}
