import type { DineoutBooking, DineoutRestaurant, DineoutSlot } from '../../../shared/types.js'

export interface SwiggyClient {
  searchDineout(params: {
    userId: string
    query: string
    latitude: number
    longitude: number
    offset?: number
  }): Promise<{ restaurants: DineoutRestaurant[]; nextOffset?: number }>
  getRestaurantDetails(params: {
    userId: string
    restaurantId: string
    latitude?: number
    longitude?: number
  }): Promise<DineoutRestaurant>
  getSlots(params: {
    userId: string
    restaurantId: string
    latitude?: number
    longitude?: number
  }): Promise<DineoutSlot[]>
  bookTable(params: {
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
  }): Promise<DineoutBooking>
  getBookingStatus(params: {
    userId: string
    bookingId: string
  }): Promise<{ bookingId: string; status: string }>
}

export class SwiggyAuthRequiredError extends Error {
  constructor(message = 'Please connect your Swiggy account to continue') {
    super(message)
    this.name = 'SwiggyAuthRequiredError'
  }
}

export class SwiggyApiError extends Error {
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'SwiggyApiError'
    this.status = status
  }
}
