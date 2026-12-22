import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type Database from 'better-sqlite3'
import { config } from '../config.js'
import { hmacPhone, phoneLast2, signInviteToken } from '../crypto.js'
import { closeDb, getDb, openDb, runMigrations } from './index.js'

interface RegistrySeed {
  registrationId: string
  name: string
  email: string
}

interface RosterSeed {
  id: string
  name: string
  role: string
  phone: string
}

function loadJsonSeed<T>(filename: string): T {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(dir, '../seed', filename),
    path.resolve(dir, '../../src/seed', filename),
    path.resolve(process.cwd(), 'src/seed', filename),
    path.resolve(process.cwd(), 'server/src/seed', filename),
  ]
  const found = candidates.find((p) => fs.existsSync(p))
  if (!found) {
    throw new Error(`Seed file ${filename} not found`)
  }
  return JSON.parse(fs.readFileSync(found, 'utf8')) as T
}

export function seedDb(db: Database.Database = getDb()): void {
  const registrySeed = loadJsonSeed<RegistrySeed[]>('under25_registry.json')
  const rosterSeed = loadJsonSeed<RosterSeed[]>('college_roster.json')
  const now = new Date().toISOString()

  const tx = db.transaction(() => {
    const insertReg = db.prepare(`
      INSERT OR IGNORE INTO under25_registry (registration_id, name, email)
      VALUES (?, ?, ?)
    `)
    for (const r of registrySeed) {
      insertReg.run(r.registrationId, r.name, r.email.toLowerCase())
    }

    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users (id, role, name, email, phone_hmac, phone_last2, registration_id, approved_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const coordinators = [
      { id: 'coord-1', name: 'Meera Nair', email: 'meera@college.edu', reg: 'U25-COORD-101' },
      { id: 'coord-2', name: 'Vikram Rao', email: 'vikram@college.edu', reg: 'U25-COORD-102' },
      { id: 'coord-3', name: 'Neha Kulkarni', email: 'neha@college.edu', reg: 'U25-COORD-103' },
    ]
    for (const c of coordinators) {
      insertUser.run(c.id, 'COORDINATOR', c.name, c.email, null, null, c.reg, 0, now)
    }

    const students = [
      { id: 'stu-1', name: 'Aarav Sharma', email: 'aarav@college.edu', phone: '9000000001', approved: 1 },
      { id: 'stu-2', name: 'Diya Patel', email: 'diya@college.edu', phone: '9000000002', approved: 1 },
      { id: 'stu-3', name: 'Rohan Verma', email: 'rohan@college.edu', phone: '9000000003', approved: 1 },
      { id: 'stu-4', name: 'Ananya Iyer', email: 'ananya@college.edu', phone: '9000000004', approved: 1 },
      { id: 'stu-5', name: 'Kabir Mehta', email: 'kabir@college.edu', phone: '9000000005', approved: 1 },
      { id: 'stu-6', name: 'Ishaan Gupta', email: 'ishaan@college.edu', phone: '9000000006', approved: 1 },
      { id: 'stu-7', name: 'Priya Nair', email: 'priya@college.edu', phone: '9000000007', approved: 1 },
      { id: 'stu-8', name: 'Arjun Menon', email: 'arjun@college.edu', phone: '9000000008', approved: 1 },
      { id: 'stu-9', name: 'Sanya Kapoor', email: 'sanya@college.edu', phone: '9000000009', approved: 1 },
      { id: 'stu-10', name: 'Devansh Joshi', email: 'devansh@college.edu', phone: '9000000010', approved: 0 },
    ]
    for (const s of students) {
      insertUser.run(s.id, 'STUDENT', s.name, s.email, hmacPhone(s.phone), phoneLast2(s.phone), null, s.approved, now)
    }

    const insertStaffRoster = db.prepare(`
      INSERT OR IGNORE INTO staff_roster (id, name, role, phone_hmac, phone_last2, status, added_by, approved_by, swiggy_linked, created_at, reviewed_at)
      VALUES (?, ?, ?, ?, ?, 'active', NULL, 'coord-2', 0, ?, ?)
    `)
    for (const st of rosterSeed) {
      const pHmac = hmacPhone(st.phone)
      const pLast2 = phoneLast2(st.phone)
      insertStaffRoster.run(st.id, st.name, st.role, pHmac, pLast2, now, now)
      insertUser.run(st.id, 'STAFF', st.name, null, pHmac, pLast2, null, 0, now)
    }

    const insertQuest = db.prepare(`
      INSERT OR IGNORE INTO quests (id, name, description, expected_actions_json, requirements, coordinator_id, requires_spend, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `)
    const quests = [
      { id: 'quest-1', name: 'Campus Clean-Up Drive', desc: 'Join the Saturday morning quad & hostel lane clean-up and upload a photo log.', actions: ['Attend 2-hour clean-up', 'Upload team photo'], req: 'Clear photo of cleaned zone with 2+ volunteers.', coord: 'coord-1', spend: 0 },
      { id: 'quest-2', name: 'Under25 Summit Check-In Desk', desc: 'Volunteer 2 hours at the Under25 Summit registration desk.', actions: ['Complete 2-hour desk shift', 'Upload shift badge photo'], req: 'Photo of volunteer pass at the registration desk.', coord: 'coord-2', spend: 0 },
      { id: 'quest-3', name: 'Zero-Waste Canteen Audit', desc: 'Document plate-waste reduction tips at the main canteen.', actions: ['Survey 5 diners', 'Submit audit checklist photo'], req: 'Photo of completed canteen audit sheet.', coord: 'coord-3', spend: 0 },
      { id: 'quest-4', name: 'Freshers Peer Buddy Session', desc: 'Host a 45-minute campus orientation walkthrough for first-year students.', actions: ['Host 45-min walkthrough', 'Upload session selfie'], req: 'Group photo from the orientation room.', coord: 'coord-1', spend: 0 },
      { id: 'quest-5', name: 'Library Book-Swap Corner', desc: 'Donate or exchange 2 semester textbooks at the student book-swap shelf.', actions: ['Place books on swap shelf', 'Upload shelf photo'], req: 'Photo of donated/swapped books at the library desk.', coord: 'coord-2', spend: 0 },
      { id: 'quest-6', name: 'Campus Cafe Tasting Review', desc: 'Try a student-run pop-up stall and post a photo review for the club zine.', actions: ['Visit pop-up stall', 'Upload dish photo + review'], req: 'Photo of the dish and a 2-sentence review note.', coord: 'coord-3', spend: 1 },
      { id: 'quest-7', name: 'Hostel Night Snack Share', desc: 'Organize a late-night exam study snack table for your hostel wing.', actions: ['Set up study snack table', 'Upload table photo'], req: 'Photo of the study group snack table.', coord: 'coord-2', spend: 1 },
      { id: 'quest-8', name: 'Local Bakery Sustainability Feature', desc: 'Pick up a zero-plastic pastry box from a campus partner bakery.', actions: ['Bring reusable box', 'Upload eco-pack photo'], req: 'Photo showing reusable container at pickup.', coord: 'coord-3', spend: 1 },
    ]
    for (const q of quests) {
      insertQuest.run(q.id, q.name, q.desc, JSON.stringify(q.actions), q.req, q.coord, q.spend, now)
    }

    const insertSub = db.prepare(`
      INSERT OR IGNORE INTO submissions (id, quest_id, student_id, proof_file, note, status, reviewed_by, reviewed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    // 9 distinct students approved on coord-1's quest-1 (coord-1 is 1 short of COORD_REWARD_EVERY=10)
    for (let i = 0; i < 9; i++) {
      const stu = students[i]
      insertSub.run(
        `sub-seed-${i + 1}`,
        'quest-1',
        stu.id,
        'seed-proof.jpg',
        `Completed Campus Clean-Up Drive (${stu.name})`,
        'approved',
        'coord-2',
        now,
        now,
      )
    }
    // 1 pending submission for stu-1 on quest-2 (coord-2's quest)
    insertSub.run(
      'sub-seed-pending-1',
      'quest-2',
      'stu-1',
      'seed-desk.jpg',
      'Volunteered at Under25 Summit morning check-in desk.',
      'pending',
      null,
      null,
      now,
    )

    // Seed a ready-to-use demo staff gift & invite for staff-1 (Ramesh Kumar, phone 9876543210)
    db.prepare(
      `INSERT OR IGNORE INTO rewards (id, owner_id, owner_role, milestone, status, choice_type, unlocked_at)
       VALUES ('rew-demo-staff', 'stu-2', 'STUDENT', 3, 'gifted', 'FOOD', ?)`,
    ).run(now)
    db.prepare(
      `INSERT OR IGNORE INTO staff_gifts (id, reward_id, giver_id, staff_id, mode, choice_type, status, created_at)
       VALUES ('gift-demo-1', 'rew-demo-staff', 'stu-2', 'staff-1', 'named', 'FOOD', 'invited', ?)`,
    ).run(now)
    const demoExpMs = Date.now() + config.inviteTtlHours * 60 * 60 * 1000
    const demoToken = signInviteToken({
      jti: 'demo-invite-1',
      giftId: 'gift-demo-1',
      staffId: 'staff-1',
      exp: demoExpMs,
    })
    db.prepare(
      `INSERT OR IGNORE INTO invites (jti, gift_id, staff_id, token, phone_verified, swiggy_linked, used_at, expires_at, created_at)
       VALUES ('demo-invite-1', 'gift-demo-1', 'staff-1', ?, 0, 0, NULL, ?, ?)`,
    ).run(demoToken, new Date(demoExpMs).toISOString(), now)
  })

  tx()
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const db = openDb(config.databasePath)
  runMigrations(db)
  seedDb(db)
  console.log(`Seed complete for ${config.databasePath}`)
  closeDb()
}
