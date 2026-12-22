import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function loadLocalEnv(): void {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'server/.env'),
    path.resolve(dir, '../.env'),
    path.resolve(dir, '../../.env'),
  ]
  const envPath = candidates.find((p) => fs.existsSync(p))
  if (!envPath) return
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    const val = trimmed.slice(eq + 1).trim()
    if (key && !(key in process.env)) {
      process.env[key] = val
    }
  }
}

loadLocalEnv()

function requireSecret(name: string): string {
  const val = process.env[name]?.trim()
  if (val && val.length >= 16) return val
  throw new Error(
    `Missing required secret environment variable ${name} (must be at least 16 characters). Check .env.example.`,
  )
}

function getPositiveInt(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

export const isTestEnv = process.env.NODE_ENV === 'test'

export const config = {
  port: getPositiveInt('PORT', 3001),
  clientOrigin: process.env.CLIENT_ORIGIN?.trim() || 'http://localhost:5173',
  databasePath: process.env.DATABASE_PATH?.trim() || (isTestEnv ? ':memory:' : './data/campus_quests.db'),
  sessionSecret: requireSecret('SESSION_SECRET'),
  couponPepper: requireSecret('COUPON_PEPPER'),
  inviteSecret: requireSecret('INVITE_SECRET'),
  tokenEncKey: requireSecret('TOKEN_ENC_KEY'),
  swiggyMode: (process.env.SWIGGY_MODE?.trim() === 'mock' && isTestEnv ? 'mock' : 'mcp') as 'mcp' | 'mock',
  swiggyMcpBaseUrl: (process.env.SWIGGY_MCP_BASE_URL?.trim() || 'https://mcp.swiggy.com').replace(/\/+$/, ''),
  swiggyOauthRedirectUri:
    process.env.SWIGGY_OAUTH_REDIRECT_URI?.trim() || 'http://localhost:3001/auth/swiggy/callback',
  nominatimUserAgent:
    process.env.NOMINATIM_USER_AGENT?.trim() || 'SwiggyCampusQuests/1.0 (campus-quests@example.edu)',
  geocoderProvider: process.env.GEOCODER_PROVIDER?.trim() || 'nominatim',
  geocoderApiKey: process.env.GEOCODER_API_KEY?.trim() || '',
  questRewardEvery: getPositiveInt('QUEST_REWARD_EVERY', 3),
  coordRewardEvery: getPositiveInt('COORD_REWARD_EVERY', 10),
  maxGiftsPerStaffMonth: getPositiveInt('MAX_GIFTS_PER_STAFF_MONTH', 2),
  inviteTtlHours: getPositiveInt('INVITE_TTL_HOURS', 24),
  couponTtlDays: getPositiveInt('COUPON_TTL_DAYS', 30),
  bonusValue: getPositiveInt('BONUS_VALUE', 50),
}
