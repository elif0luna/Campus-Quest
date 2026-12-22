import crypto from 'node:crypto'
import { config } from './config.js'

function deriveEncKey(): Buffer {
  return crypto.createHash('sha256').update(config.tokenEncKey).digest()
}

export function hmacPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return crypto.createHmac('sha256', config.couponPepper).update(`phone:${digits}`).digest('hex')
}

export function phoneLast2(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.slice(-2) || '**'
}

export function hashOpaque(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function encryptToken(plaintext: string): string {
  const key = deriveEncKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptToken(ciphertext: string): string {
  const parts = ciphertext.split('.')
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token format')
  }
  const [ivB64, tagB64, dataB64] = parts
  const key = deriveEncKey()
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}

export interface InvitePayload {
  jti: string
  giftId: string
  staffId: string
  exp: number
}

export function signInviteToken(payload: InvitePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', config.inviteSecret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyInviteToken(token: string): InvitePayload | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  const expectedSig = crypto
    .createHmac('sha256', config.inviteSecret)
    .update(encoded)
    .digest('base64url')
  const a = Buffer.from(sig, 'utf8')
  const b = Buffer.from(expectedSig, 'utf8')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as InvitePayload
    if (!parsed.jti || !parsed.giftId || !parsed.staffId || !parsed.exp) return null
    if (Date.now() > parsed.exp) return null
    return parsed
  } catch {
    return null
  }
}
