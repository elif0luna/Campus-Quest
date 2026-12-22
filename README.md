# Swiggy Campus Quests

Full-stack prototype for **Swiggy Food for Thought 2.0**: SQLite-backed quests, two-person staff roster approvals, HMAC-hashed reveal-once coupons, append-only hash-chained audit logs, Nominatim geo proxy, and real Swiggy Dineout MCP OAuth integration.

## Setup

1. Copy `.env.example` to `server/.env` and fill required secrets (`SESSION_SECRET`, `COUPON_PEPPER`, `INVITE_SECRET`, `TOKEN_ENC_KEY`, each >=16 chars). Server fails fast if any required secret is missing.
2. Install dependencies:
   ```bash
   npm install
   npm --prefix server install
   npm --prefix client install
   ```
3. Migrate & seed SQLite (`better-sqlite3`, WAL, FK ON):
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Run dev servers:
   ```bash
   npm run dev
   ```
   Client: `http://localhost:5173` · Server: `http://localhost:3001` · Tests: `npm test`

## Swiggy OAuth Note

- `SWIGGY_MODE=mcp` connects to `https://mcp.swiggy.com` using `@modelcontextprotocol/sdk` Streamable HTTP with Dynamic Client Registration + PKCE S256 (`scope: mcp:tools`).
- `http://localhost:3001/auth/swiggy/callback` works for local dev; production domains require Swiggy Builders Club invite approval.
- Tokens are AES-256-GCM encrypted at rest in `swiggy_links` and never sent to the client or logged.

## Simulated vs Real

| Component | Status | Notes |
| --- | --- | --- |
| Campus Quests Auth OTP | Simulated | Mock OTP `123456` -> DB-backed httpOnly JWT session cookie |
| Coupons & PARTNER_BONUS | Simulated | `Redeemable in Campus Quests` (HMAC-SHA256 stored, reveal once; partner integration required for checkout) |
| Swiggy Sign-in / Dineout Search / Booking | Real (MCP) | Uses `search_restaurants_dineout`, `get_restaurant_details`, `get_available_slots`, `book_table`, `get_booking_status` (mock only when `NODE_ENV=test`) |
| Geocoding | Real (Server Proxy) | Nominatim via `/api/geo/search` & `/api/geo/reverse`, <=1 req/s throttle, 30-day cache (`© OpenStreetMap contributors`) |

## Privacy Notes

- Staff phones are stored strictly as HMAC hash + last 2 digits; no giver identities appear on staff or coordinator gift views.
- Browser geolocation requires explicit consent; coordinates stay in memory only for the current search and are never displayed, persisted, or logged.
- Uploaded proof images are verified by magic bytes (`file-type`), re-encoded with `sharp` to strip EXIF/GPS, and served only via authenticated endpoints with `X-Content-Type-Options: nosniff`.
