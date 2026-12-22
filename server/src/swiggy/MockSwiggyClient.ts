import crypto from 'node:crypto'
import type { DineoutBooking, DineoutRestaurant, DineoutSlot } from '../../../shared/types.js'
import { SwiggyApiError, type SwiggyClient } from './types.js'

function buildSevenDaySlots(restIndex: number): DineoutSlot[] {
  const slots: DineoutSlot[] = []
  const times = [
    { time: '1:00 PM', res: '13:00', paid: false, deal: 'Free table reservation' },
    { time: '7:00 PM', res: '19:00', paid: false, deal: 'Flat 25% off bill' },
    { time: '8:30 PM', res: '20:30', paid: true, deal: 'Pre-paid cover deal (unavailable)' },
  ]
  const today = new Date()
  for (let d = 0; d < 7; d++) {
    const dt = new Date(today.getTime() + d * 24 * 60 * 60 * 1000)
    const dateStr = dt.toISOString().slice(0, 10)
    for (let t = 0; t < times.length; t++) {
      slots.push({
        slotId: `slot-r${restIndex}-d${d}-t${t}`,
        itemId: `deal-r${restIndex}-t${t}`,
        date: dateStr,
        time: times[t].time,
        reservationTime: `${dateStr}T${times[t].res}:00`,
        requiresPayment: times[t].paid,
        dealTitle: times[t].deal,
      })
    }
  }
  return slots
}

const TEST_RESTAURANTS: DineoutRestaurant[] = [
  {
    id: 'test-rest-1',
    name: 'Test Bistro',
    cuisines: ['North Indian', 'Cafe'],
    locality: 'Indiranagar',
    latitude: 12.9784,
    longitude: 77.6408,
    distanceKm: 1.2,
    rating: 4.5,
    costForTwo: 700,
    deals: ['Flat 25% off bill'],
    slots: buildSevenDaySlots(1),
  },
  {
    id: 'test-rest-2',
    name: 'Test Pizzeria',
    cuisines: ['Italian'],
    locality: 'Koramangala',
    latitude: 12.9352,
    longitude: 77.6245,
    distanceKm: 2.8,
    rating: 4.4,
    costForTwo: 950,
    deals: ['20% off dine-in'],
    slots: buildSevenDaySlots(2),
  },
]

/**
 * Test-only mock client (used exclusively when NODE_ENV === 'test' and SWIGGY_MODE === 'mock').
 */
export class MockSwiggyClient implements SwiggyClient {
  public failNextBook = false
  private readonly statuses = new Map<string, string>()

  async searchDineout(params: {
    userId: string
    query: string
    latitude: number
    longitude: number
    offset?: number
  }): Promise<{ restaurants: DineoutRestaurant[]; nextOffset?: number }> {
    const q = params.query.trim().toLowerCase()
    const offset = params.offset ?? 0
    const matches = TEST_RESTAURANTS.filter(
      (r) =>
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.locality.toLowerCase().includes(q) ||
        r.cuisines.some((c) => c.toLowerCase().includes(q)),
    )
    const slice = matches.slice(offset, offset + 5)
    return {
      restaurants: slice,
      nextOffset: offset + 5 < matches.length ? offset + 5 : undefined,
    }
  }

  async getRestaurantDetails(params: { userId: string; restaurantId: string }): Promise<DineoutRestaurant> {
    const found = TEST_RESTAURANTS.find((r) => r.id === params.restaurantId)
    if (!found) throw new SwiggyApiError('Restaurant not found', 404)
    return found
  }

  async getSlots(params: { userId: string; restaurantId: string }): Promise<DineoutSlot[]> {
    const found = await this.getRestaurantDetails(params)
    return found.slots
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
    if (this.failNextBook) {
      this.failNextBook = false
      throw new SwiggyApiError('Simulated booking failure', 502)
    }
    const rest = await this.getRestaurantDetails({ userId: params.userId, restaurantId: params.restaurantId })
    const bookingId = `DO-TEST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
    this.statuses.set(bookingId, 'confirmed')
    return {
      bookingId,
      restaurantName: rest.name,
      slot: `${params.date} ${params.time}`,
      partySize: params.partySize,
      customerPhoneMasked: params.customerPhoneMasked,
      couponMasked: params.couponMasked,
      status: 'confirmed',
      source: 'mock',
      createdAt: new Date().toISOString(),
    }
  }

  async getBookingStatus(params: { userId: string; bookingId: string }): Promise<{ bookingId: string; status: string }> {
    return {
      bookingId: params.bookingId,
      status: this.statuses.get(params.bookingId) || 'confirmed',
    }
  }
}
