import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fileTypeFromBuffer } from 'file-type'
import multer from 'multer'
import sharp from 'sharp'

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])

const dir = path.dirname(fileURLToPath(import.meta.url))
let uploadDir = path.resolve(dir, '../storage/uploads')

export function setUploadDir(customDir: string): void {
  uploadDir = customDir
}

export function getUploadDir(): string {
  return uploadDir
}

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
})

export async function processAndSaveProofImage(buffer: Buffer): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Image file is required')
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 2 MB limit')
  }

  const detected = await fileTypeFromBuffer(buffer)
  if (!detected || !ALLOWED_MIMES.has(detected.mime)) {
    throw new Error('Only valid JPEG, PNG, or WebP images are allowed')
  }

  fs.mkdirSync(uploadDir, { recursive: true })

  // Re-encode with sharp to strip EXIF, GPS, and any embedded metadata
  let pipeline = sharp(buffer).rotate()
  let ext: string
  if (detected.mime === 'image/png') {
    pipeline = pipeline.png({ compressionLevel: 9 })
    ext = 'png'
  } else if (detected.mime === 'image/webp') {
    pipeline = pipeline.webp({ quality: 85 })
    ext = 'webp'
  } else {
    pipeline = pipeline.jpeg({ quality: 85 })
    ext = 'jpg'
  }

  const sanitized = await pipeline.toBuffer()
  const filename = `${crypto.randomBytes(16).toString('hex')}.${ext}`
  const targetPath = path.join(uploadDir, filename)
  fs.writeFileSync(targetPath, sanitized)
  return filename
}

export function resolveSafeUploadPath(filename: string): string | null {
  if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(filename)) {
    return null
  }
  const fullPath = path.resolve(uploadDir, filename)
  if (!fullPath.startsWith(path.resolve(uploadDir))) {
    return null
  }
  return fs.existsSync(fullPath) ? fullPath : null
}
