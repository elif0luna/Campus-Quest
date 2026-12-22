import React, { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { City, State } from 'country-state-city'
import QRCode from 'qrcode'
import type { CouponView, DineoutBooking, DineoutRestaurant, DineoutSlot } from '../../../shared/types'
import { useAuth } from '../context/AuthContext'
import { api } from '../services/api'

const CUISINE_CHIPS = ['North Indian', 'South Indian', 'Italian', 'Asian', 'Cafe', 'Rooftop']

export const DineoutPage: React.FC = () => {
  const { user, revision, bumpRevision } = useAuth()
  const location = useLocation()
  const prefilledCoupon = (location.state as { couponCode?: string } | null)?.couponCode || ''

  // Step 1: Coupon verification
  const [myDineoutCoupons, setMyDineoutCoupons] = useState<CouponView[]>([])
  const [couponInput, setCouponInput] = useState(prefilledCoupon)
  const [bookingSessionId, setBookingSessionId] = useState<string | null>(null)
  const [verifiedCoupon, setVerifiedCoupon] = useState<CouponView | null>(null)

  // Step 2: Location (offline country-state-city + server Nominatim proxy)
  const states = useMemo(() => State.getStatesOfCountry('IN'), [])
  const [selectedStateCode, setSelectedStateCode] = useState('KA')
  const cities = useMemo(
    () => (selectedStateCode ? City.getCitiesOfState('IN', selectedStateCode) : []),
    [selectedStateCode],
  )
  const [selectedCityName, setSelectedCityName] = useState('Bengaluru')
  const [areaText, setAreaText] = useState('')
  const [searchCoords, setSearchCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [showGeoConsent, setShowGeoConsent] = useState(false)

  // Step 3: Restaurants
  const [query, setQuery] = useState('')
  const [restaurants, setRestaurants] = useState<DineoutRestaurant[]>([])
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | undefined>(undefined)

  // Step 4 & 5: Details, slots, booking form
  const [selectedRest, setSelectedRest] = useState<(DineoutRestaurant & { slots: DineoutSlot[] }) | null>(null)
  const [customerName, setCustomerName] = useState(user?.name || '')
  const [customerPhone, setCustomerPhone] = useState('')
  const [partySize, setPartySize] = useState(2)
  const [selectedDate, setSelectedDate] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [selectedSlotId, setSelectedSlotId] = useState('')
  const [customTime, setCustomTime] = useState('19:30')
  const [confirmStep, setConfirmStep] = useState(false)
  const [bookings, setBookings] = useState<DineoutBooking[]>([])
  const [bookingQrs, setBookingQrs] = useState<Record<string, string>>({})

  const [busy, setBusy] = useState(false)
  const [needsSwiggyConnect, setNeedsSwiggyConnect] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([api.getCoupons(), api.getBookings()])
      .then(async ([coupons, bks]) => {
        setMyDineoutCoupons(coupons.filter((c) => c.type === 'DINEOUT'))
        setBookings(bks)
        const qrEntries = await Promise.all(
          bks.map(async (b) => {
            const payload = JSON.stringify({
              bookingId: b.bookingId,
              restaurant: b.restaurantName,
              slot: b.slot,
              partySize: b.partySize,
              status: b.status,
            })
            return [b.bookingId, await QRCode.toDataURL(payload, { width: 140, margin: 1 })] as const
          }),
        )
        setBookingQrs(Object.fromEntries(qrEntries))
      })
      .catch(() => {})
  }, [revision])

  const handleConnectSwiggy = async () => {
    setError(null)
    try {
      const res = await api.startSwiggyOAuth('/dineout')
      window.location.href = res.authorizationUrl
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Swiggy')
    }
  }

  const handleVerifyCoupon = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const res = await api.verifyDineoutCoupon(couponInput.trim())
      setBookingSessionId(res.bookingSessionId)
      setVerifiedCoupon(res.coupon)
      setSuccess(`Coupon verified (${res.coupon.maskedCode}). Proceed to select location.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid coupon')
    } finally {
      setBusy(false)
    }
  }

  const resolveCoordsForSearch = async (): Promise<{ lat: number; lng: number }> => {
    if (areaText.trim()) {
      const q = `${areaText.trim()}, ${selectedCityName}`
      const geo = await api.geoSearch(q)
      if (geo.results[0]) {
        const coords = { lat: geo.results[0].lat, lng: geo.results[0].lng }
        setSearchCoords(coords)
        return coords
      }
    }
    const cityObj = cities.find((c) => c.name.toLowerCase() === selectedCityName.toLowerCase())
    if (cityObj?.latitude && cityObj?.longitude) {
      const coords = { lat: Number(cityObj.latitude), lng: Number(cityObj.longitude) }
      setSearchCoords(coords)
      return coords
    }
    return { lat: 12.9716, lng: 77.5946 }
  }

  const handleSearchRestaurants = async (customQuery?: string, customOffset = 0) => {
    setBusy(true)
    setError(null)
    setNeedsSwiggyConnect(false)
    try {
      const coords = customOffset > 0 && searchCoords ? searchCoords : await resolveCoordsForSearch()
      const q = customQuery ?? (query.trim() || areaText.trim() || selectedCityName)
      const res = await api.searchDineout({
        query: q,
        lat: coords.lat,
        lng: coords.lng,
        offset: customOffset,
      })
      setRestaurants(res.restaurants)
      setOffset(customOffset)
      setNextOffset(res.nextOffset)
      setSelectedRest(null)
    } catch (err) {
      const e = err as Error & { code?: string; status?: number }
      if (e.code === 'SWIGGY_AUTH_REQUIRED' || e.status === 401) {
        setNeedsSwiggyConnect(true)
      }
      setError(e.message || 'Search failed')
    } finally {
      setBusy(false)
    }
  }

  const handleGeolocate = () => {
    setShowGeoConsent(false)
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser; please select manually.')
      return
    }
    setBusy(true)
    setError(null)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const rev = await api.geoReverse(pos.coords.latitude, pos.coords.longitude)
          // Keep coords strictly in memory for the current search; never display or persist
          setSearchCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude })
          if (rev.result) {
            if (rev.result.state) {
              const matchedState = states.find(
                (s) => s.name.toLowerCase() === rev.result!.state!.toLowerCase(),
              )
              if (matchedState) setSelectedStateCode(matchedState.isoCode)
            }
            if (rev.result.city) setSelectedCityName(rev.result.city)
            if (rev.result.area) setAreaText(rev.result.area)
          }
          setSuccess('Location detected. Fields remain editable below.')
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not reverse-geocode location')
        } finally {
          setBusy(false)
        }
      },
      () => {
        setBusy(false)
        setError('Location permission denied or timed out. Please choose State, City, and Area manually.')
      },
      { timeout: 8000 },
    )
  }

  const handleOpenDetails = async (id: string) => {
    setBusy(true)
    setError(null)
    setConfirmStep(false)
    try {
      const details = await api.getRestaurantDetails(id, searchCoords?.lat, searchCoords?.lng)
      setSelectedRest(details)
      const freeSlots = details.slots.filter((s) => !s.requiresPayment)
      const firstDate = freeSlots[0]?.date || details.slots[0]?.date || new Date().toLocaleDateString('en-CA')
      setSelectedDate(firstDate)
      const firstSlot = freeSlots.find((s) => s.date === firstDate) || freeSlots[0]
      setSelectedSlotId(firstSlot?.slotId || '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load restaurant details')
    } finally {
      setBusy(false)
    }
  }

  const slotsForDate = selectedRest
    ? selectedRest.slots.filter((s) => s.date === selectedDate)
    : []
  const chosenSlot = slotsForDate.find((s) => s.slotId === selectedSlotId)
  const effectiveTime = chosenSlot ? chosenSlot.time : customTime
  const effectiveSlotId = chosenSlot ? chosenSlot.slotId : `custom-${selectedDate}-${customTime}`
  const effectiveItemId = chosenSlot ? chosenSlot.itemId : 'custom-reservation'
  const effectiveReservationTime = chosenSlot
    ? chosenSlot.reservationTime
    : `${selectedDate}T${customTime}:00`

  const handleConfirmBook = async () => {
    if (!bookingSessionId || !selectedRest || !searchCoords) return
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const booking = await api.bookTable({
        bookingSessionId,
        restaurantId: selectedRest.id,
        slotId: effectiveSlotId,
        itemId: effectiveItemId,
        reservationTime: effectiveReservationTime,
        date: selectedDate,
        time: effectiveTime,
        partySize,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        latitude: searchCoords.lat,
        longitude: searchCoords.lng,
      })
      const qrUrl = await QRCode.toDataURL(
        JSON.stringify({
          bookingId: booking.bookingId,
          restaurant: booking.restaurantName,
          slot: booking.slot,
          partySize: booking.partySize,
          status: booking.status,
        }),
        { width: 140, margin: 1 },
      )
      setBookingQrs((prev) => ({ ...prev, [booking.bookingId]: qrUrl }))
      setBookings((prev) => [booking, ...prev])
      setSuccess(`Table booked! Ref: ${booking.bookingId} (${booking.status}). Show the QR code below at the restaurant.`)
      setConfirmStep(false)
      setSelectedRest(null)
      setBookingSessionId(null)
      setVerifiedCoupon(null)
      setCouponInput('')
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed; coupon lock released')
      setConfirmStep(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Swiggy Dineout Booking</h1>
          <p>Step-by-step reservation using a verified DINEOUT coupon and live Swiggy MCP.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void handleConnectSwiggy()}>
          {user?.swiggyLinked ? 'Reconnect Swiggy' : 'Connect Swiggy'}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {needsSwiggyConnect && (
        <div className="alert alert-info">
          Swiggy account connection is required before searching restaurants.{' '}
          <button type="button" className="btn btn-primary" style={{ marginLeft: 8 }} onClick={() => void handleConnectSwiggy()}>
            Connect Swiggy
          </button>
        </div>
      )}
      {success && <div className="alert alert-success">{success}</div>}

      {/* Step 1: Coupon */}
      <article className="card">
        <h2 className="card-title">Step 1: Verify DINEOUT Coupon</h2>
        {myDineoutCoupons.length > 0 && (
          <div className="muted">
            Your DINEOUT coupons:{' '}
            {myDineoutCoupons.map((c) => `${c.maskedCode} (${c.status})`).join(', ')}
          </div>
        )}
        <form className="row-gap" onSubmit={handleVerifyCoupon}>
          <input
            type="text"
            className="text-input"
            placeholder="Paste CQ-XXXX-XXXX-XXXX"
            value={couponInput}
            onChange={(e) => setCouponInput(e.target.value)}
            style={{ minWidth: 240 }}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Verify Coupon
          </button>
          {verifiedCoupon && (
            <span className="badge badge-green">Verified: {verifiedCoupon.maskedCode}</span>
          )}
        </form>
      </article>

      {/* Step 2: Location */}
      {bookingSessionId && (
        <article className="card">
          <div className="row-between">
            <h2 className="card-title">Step 2: Select Location</h2>
            <button type="button" className="btn btn-secondary" onClick={() => setShowGeoConsent(true)}>
              Use my location
            </button>
          </div>
          {showGeoConsent && (
            <div className="alert alert-info row-between">
              <span>Allow location access once to fill State, City, and Area for this search? Coordinates are never stored or displayed.</span>
              <div className="row-gap">
                <button type="button" className="btn btn-primary" onClick={handleGeolocate}>
                  Allow once
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setShowGeoConsent(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          <div className="grid-cards">
            <div className="field">
              <label htmlFor="geo-state">State</label>
              <select
                id="geo-state"
                className="select-input"
                value={selectedStateCode}
                onChange={(e) => {
                  setSelectedStateCode(e.target.value)
                  const nextCities = City.getCitiesOfState('IN', e.target.value)
                  if (nextCities[0]) setSelectedCityName(nextCities[0].name)
                }}
              >
                {states.map((s) => (
                  <option key={s.isoCode} value={s.isoCode}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="geo-city">City</label>
              <select
                id="geo-city"
                className="select-input"
                value={selectedCityName}
                onChange={(e) => setSelectedCityName(e.target.value)}
              >
                {cities.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="geo-area">Area</label>
              <input
                id="geo-area"
                className="text-input"
                placeholder="e.g. Indiranagar"
                value={areaText}
                onChange={(e) => setAreaText(e.target.value)}
              />
            </div>
          </div>

          <div className="row-gap">
            {CUISINE_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="btn btn-secondary"
                style={{ padding: '5px 10px', fontSize: '0.82rem' }}
                onClick={() => {
                  setQuery(chip)
                  void handleSearchRestaurants(chip, 0)
                }}
              >
                {chip}
              </button>
            ))}
          </div>

          <div className="row-gap">
            <input
              type="search"
              className="text-input"
              placeholder="Cuisine or restaurant search..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="button" className="btn btn-primary" onClick={() => void handleSearchRestaurants(undefined, 0)} disabled={busy}>
              Search Restaurants
            </button>
          </div>
          <span className="muted" style={{ fontSize: '0.78rem' }}>
            Geocoding: © OpenStreetMap contributors
          </span>
        </article>
      )}

      {/* Step 3: Restaurant list */}
      {bookingSessionId && !selectedRest && restaurants.length > 0 && (
        <div className="form-stack">
          <div className="grid-cards">
            {restaurants.map((rest) => (
              <article key={rest.id} className="card">
                <div className="row-between">
                  <h3 className="card-title">{rest.name}</h3>
                  <span className="badge badge-green">★ {rest.rating}</span>
                </div>
                <div className="muted">
                  {rest.cuisines.join(', ')} · ₹{rest.costForTwo} for two
                  {rest.distanceKm !== undefined ? ` · ${rest.distanceKm} km` : ''}
                </div>
                {rest.deals[0] && <span className="badge badge-orange" style={{ alignSelf: 'flex-start' }}>{rest.deals[0]}</span>}
                <button type="button" className="btn btn-primary" onClick={() => void handleOpenDetails(rest.id)} disabled={busy}>
                  View Details &amp; Slots
                </button>
              </article>
            ))}
          </div>
          <div className="row-gap">
            {offset > 0 && (
              <button type="button" className="btn btn-secondary" onClick={() => void handleSearchRestaurants(undefined, Math.max(0, offset - 5))}>
                Previous
              </button>
            )}
            {nextOffset !== undefined && (
              <button type="button" className="btn btn-secondary" onClick={() => void handleSearchRestaurants(undefined, nextOffset)}>
                Next Page
              </button>
            )}
          </div>
        </div>
      )}

      {/* Step 4 & 5: Details + Booking Form */}
      {bookingSessionId && selectedRest && (
        <article className="card">
          <div className="row-between">
            <h2 className="card-title">{selectedRest.name}</h2>
            <button type="button" className="btn btn-secondary" onClick={() => setSelectedRest(null)}>
              &larr; Back to list
            </button>
          </div>
          {!confirmStep ? (
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (!/^[6-9]\d{9}$/.test(customerPhone.trim())) {
                  setError('Phone must be a valid 10-digit Indian mobile number starting with 6-9')
                  return
                }
                if (chosenSlot?.requiresPayment) {
                  setError('Selected slot requires payment; choose a free slot or custom time')
                  return
                }
                if (!selectedDate || !effectiveTime) {
                  setError('Select a date and reservation time')
                  return
                }
                setConfirmStep(true)
              }}
            >
              <div className="grid-cards">
                <div className="field">
                  <label htmlFor="bk-name">Name</label>
                  <input id="bk-name" className="text-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
                </div>
                <div className="field">
                  <label htmlFor="bk-phone">Phone (10 digits, 6-9)</label>
                  <input id="bk-phone" className="text-input" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required />
                </div>
                <div className="field">
                  <label htmlFor="bk-guests">Guests</label>
                  <input id="bk-guests" type="number" min={1} max={12} className="text-input" value={partySize} onChange={(e) => setPartySize(Number(e.target.value))} required />
                </div>
                <div className="field">
                  <label htmlFor="bk-date">Date</label>
                  <input
                    id="bk-date"
                    type="date"
                    className="text-input"
                    value={selectedDate}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => {
                      setSelectedDate(e.target.value)
                      const first = selectedRest.slots.find((s) => s.date === e.target.value && !s.requiresPayment)
                      setSelectedSlotId(first?.slotId || '')
                    }}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="bk-time">
                    {slotsForDate.length > 0 ? 'Time Slot (free reservations only)' : 'Reservation Time'}
                  </label>
                  {slotsForDate.length > 0 ? (
                    <select id="bk-time" className="select-input" value={selectedSlotId} onChange={(e) => setSelectedSlotId(e.target.value)}>
                      {slotsForDate.map((s) => (
                        <option key={s.slotId} value={s.slotId} disabled={s.requiresPayment}>
                          {s.time} {s.requiresPayment ? '(Requires payment - unavailable)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="bk-time"
                      type="time"
                      className="text-input"
                      value={customTime}
                      onChange={(e) => setCustomTime(e.target.value)}
                      required
                    />
                  )}
                </div>
                <div className="field">
                  <label htmlFor="bk-coupon">Coupon (read-only)</label>
                  <input id="bk-coupon" className="text-input" value={verifiedCoupon?.maskedCode || ''} readOnly />
                </div>
              </div>
              <button type="submit" className="btn btn-primary">
                Review Confirmation Summary
              </button>
            </form>
          ) : (
            <div className="form-stack">
              <p className="muted" style={{ margin: 0 }}>
                Confirm booking at <strong>{selectedRest.name}</strong> on <strong>{selectedDate}</strong> at{' '}
                <strong>{effectiveTime}</strong> for <strong>{partySize}</strong> guests with coupon{' '}
                <strong>{verifiedCoupon?.maskedCode}</strong>.
              </p>
              <div className="row-gap">
                <button type="button" className="btn btn-primary" onClick={() => void handleConfirmBook()} disabled={busy}>
                  {busy ? 'Booking...' : 'Approve & Book'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setConfirmStep(false)} disabled={busy}>
                  Edit
                </button>
              </div>
            </div>
          )}
        </article>
      )}

      {bookings.length > 0 && (
        <article className="card">
          <h2 className="card-title">My Bookings</h2>
          {bookings.map((b) => (
            <div key={b.bookingId} className="row-between" style={{ padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
              <div>
                <strong>{b.restaurantName}</strong> · {b.slot} · {b.partySize} guests
                <div className="muted">ID: {b.bookingId} · Phone: {b.customerPhoneMasked}</div>
                <span className="badge badge-green" style={{ marginTop: 6 }}>{b.status}</span>
              </div>
              {bookingQrs[b.bookingId] && (
                <div style={{ textAlign: 'center' }}>
                  <img
                    src={bookingQrs[b.bookingId]}
                    alt={`QR code for ${b.bookingId}`}
                    style={{ width: 96, height: 96, borderRadius: 8, border: '1px solid var(--border)' }}
                  />
                  <div className="muted" style={{ fontSize: '0.72rem' }}>Show at restaurant</div>
                </div>
              )}
            </div>
          ))}
        </article>
      )}
    </section>
  )
}
