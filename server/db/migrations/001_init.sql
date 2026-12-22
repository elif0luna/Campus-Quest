PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('STUDENT', 'STAFF', 'COORDINATOR')),
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone_hmac TEXT,
  phone_last2 TEXT,
  registration_id TEXT,
  approved_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS under25_registry (
  registration_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS staff_roster (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  phone_hmac TEXT NOT NULL UNIQUE,
  phone_last2 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'rejected')) DEFAULT 'pending',
  added_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  quest_id TEXT REFERENCES quests(id),
  swiggy_linked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS quests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  expected_actions_json TEXT NOT NULL,
  requirements TEXT NOT NULL,
  coordinator_id TEXT NOT NULL REFERENCES users(id),
  requires_spend INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')) DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES quests(id),
  student_id TEXT NOT NULL REFERENCES users(id),
  proof_file TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_unique_active
  ON submissions(quest_id, student_id)
  WHERE status IN ('pending', 'approved');

CREATE TABLE IF NOT EXISTS rewards (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  owner_role TEXT NOT NULL CHECK (owner_role IN ('STUDENT', 'COORDINATOR')),
  milestone INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unlocked', 'kept', 'gifted')) DEFAULT 'unlocked',
  choice_type TEXT,
  unlocked_at TEXT NOT NULL,
  UNIQUE(owner_id, owner_role, milestone)
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code_hmac TEXT NOT NULL UNIQUE,
  masked_code TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('FOOD', 'DINEOUT', 'INSTAMART', 'EVENTS', 'GIFT', 'PARTNER_BONUS')),
  value TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('issued', 'locked', 'redeemed', 'expired')) DEFAULT 'issued',
  source_reward_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_gifts (
  id TEXT PRIMARY KEY,
  reward_id TEXT NOT NULL UNIQUE REFERENCES rewards(id),
  giver_id TEXT NOT NULL REFERENCES users(id),
  staff_id TEXT REFERENCES staff_roster(id),
  mode TEXT NOT NULL CHECK (mode IN ('named', 'pool')),
  choice_type TEXT NOT NULL CHECK (choice_type IN ('FOOD', 'DINEOUT', 'INSTAMART')),
  status TEXT NOT NULL CHECK (status IN ('pooled', 'invited', 'claimed')) DEFAULT 'pooled',
  created_at TEXT NOT NULL,
  claimed_at TEXT
);

CREATE TABLE IF NOT EXISTS invites (
  jti TEXT PRIMARY KEY,
  gift_id TEXT NOT NULL REFERENCES staff_gifts(id),
  staff_id TEXT NOT NULL REFERENCES staff_roster(id),
  token TEXT NOT NULL,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  swiggy_linked INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS swiggy_links (
  user_id TEXT PRIMARY KEY,
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  client_info_enc TEXT,
  code_verifier_enc TEXT,
  expires_at TEXT,
  swiggy_ref_hash TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('connect', 'claim')),
  invite_jti TEXT,
  code_verifier_enc TEXT NOT NULL,
  redirect_after TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  coupon_id TEXT NOT NULL REFERENCES coupons(id),
  coupon_hmac TEXT NOT NULL,
  coupon_masked TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  booking_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  restaurant_name TEXT NOT NULL,
  slot TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  customer_phone_masked TEXT NOT NULL,
  coupon_masked TEXT,
  status TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('mock', 'mcp')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS geo_cache (
  cache_key TEXT PRIMARY KEY,
  response_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
