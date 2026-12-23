/**
 * Dictator Notes — Private Supabase Storage Helpers
 * Handles validated uploads, signed URL caching, safe deletion with retry queue,
 * and independent object duplication for note copies.
 */

import { supabase, STORAGE_BUCKETS, UPLOAD_LIMITS } from './supabase-config.js';
import { generateId } from './utils.js';

const SIGNED_URL_TTL_SECONDS = 3600; // 1 hour
const CACHE_BUFFER_MS = 60 * 1000;   // Refresh 1 minute before expiry
const PENDING_DELETE_KEY = 'notespace-pending-storage-deletes';

// In-memory cache: `${bucket}:${path}` -> { url, expiresAt }
const signedUrlCache = new Map();

/**
 * Extracts and validates the safe lowercase extension for an image file.
 */
export function validateImageFile(file, maxBytes = UPLOAD_LIMITS.NOTE_IMAGE_MAX_BYTES) {
  if (!file) {
    return { valid: false, error: 'No file selected.' };
  }
  if (!UPLOAD_LIMITS.ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return {
      valid: false,
      error: `Unsupported file type (${file.type || 'unknown'}). Please upload JPG, JPEG, PNG, or WebP.`,
    };
  }
  if (file.size > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      error: `"${file.name}" exceeds the ${mb} MB size limit.`,
    };
  }

  let ext = 'jpg';
  if (file.type === 'image/png') ext = 'png';
  else if (file.type === 'image/webp') ext = 'webp';
  else if (file.name && file.name.toLowerCase().endsWith('.jpeg')) ext = 'jpeg';

  return { valid: true, ext };
}

/**
 * Uploads a picture for a note into the private `note-images` bucket.
 * Storage path: `<user_id>/<note_id>/<image_id>.<ext>`
 */
export async function uploadNoteImage(userId, noteId, file) {
  const check = validateImageFile(file, UPLOAD_LIMITS.NOTE_IMAGE_MAX_BYTES);
  if (!check.valid) throw new Error(check.error);

  const imageId = generateId();
  const storagePath = `${userId}/${noteId}/${imageId}.${check.ext}`;

  const { error } = await supabase.storage
    .from(STORAGE_BUCKETS.NOTE_IMAGES)
    .upload(storagePath, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) throw error;
  return { imageId, storagePath };
}

/**
 * Uploads a profile avatar into the private `avatars` bucket.
 * Storage path: `<user_id>/<avatar_id>.<ext>`
 */
export async function uploadAvatarImage(userId, file) {
  const check = validateImageFile(file, UPLOAD_LIMITS.AVATAR_MAX_BYTES);
  if (!check.valid) throw new Error(check.error);

  const avatarId = generateId();
  const storagePath = `${userId}/${avatarId}.${check.ext}`;

  const { error } = await supabase.storage
    .from(STORAGE_BUCKETS.AVATARS)
    .upload(storagePath, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) throw error;
  return storagePath;
}

/**
 * Returns an authorized signed URL for a private storage object,
 * cached only within its valid lifetime.
 */
export async function getSignedUrl(bucket, storagePath) {
  if (!bucket || !storagePath || !supabase) return null;

  const cacheKey = `${bucket}:${storagePath}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + CACHE_BUFFER_MS) {
    return cached.url;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  signedUrlCache.set(cacheKey, {
    url: data.signedUrl,
    expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000,
  });
  return data.signedUrl;
}

/**
 * Batch-fetches signed URLs for multiple storage paths in one API request.
 */
export async function getSignedUrlsBatch(bucket, storagePaths) {
  const resultMap = new Map();
  if (!bucket || !Array.isArray(storagePaths) || storagePaths.length === 0 || !supabase) {
    return resultMap;
  }

  const missing = [];
  for (const path of new Set(storagePaths.filter(Boolean))) {
    const cached = signedUrlCache.get(`${bucket}:${path}`);
    if (cached && cached.expiresAt > Date.now() + CACHE_BUFFER_MS) {
      resultMap.set(path, cached.url);
    } else {
      missing.push(path);
    }
  }

  if (missing.length > 0) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrls(missing, SIGNED_URL_TTL_SECONDS);

    if (!error && Array.isArray(data)) {
      const expiresAt = Date.now() + SIGNED_URL_TTL_SECONDS * 1000;
      for (const item of data) {
        if (item.path && item.signedUrl) {
          signedUrlCache.set(`${bucket}:${item.path}`, { url: item.signedUrl, expiresAt });
          resultMap.set(item.path, item.signedUrl);
        }
      }
    }
  }

  return resultMap;
}

/**
 * Copies a private note image to a brand-new storage object for a duplicated note.
 */
export async function copyNoteImageObject(userId, newNoteId, sourcePath) {
  const extMatch = (sourcePath || '').match(/\.(jpg|jpeg|png|webp)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const newImageId = generateId();
  const destPath = `${userId}/${newNoteId}/${newImageId}.${ext}`;

  const { error } = await supabase.storage
    .from(STORAGE_BUCKETS.NOTE_IMAGES)
    .copy(sourcePath, destPath);

  if (error) {
    // Fallback: download and re-upload if server-side copy fails
    const { data: blob, error: dlErr } = await supabase.storage
      .from(STORAGE_BUCKETS.NOTE_IMAGES)
      .download(sourcePath);
    if (dlErr) throw dlErr;

    const { error: upErr } = await supabase.storage
      .from(STORAGE_BUCKETS.NOTE_IMAGES)
      .upload(destPath, blob, { upsert: false });
    if (upErr) throw upErr;
  }

  return { newImageId, destPath };
}

/**
 * Removes storage objects safely. Returns { ok, failedPaths, error }.
 */
export async function removeStorageObjects(bucket, paths) {
  const cleanPaths = (paths || []).filter(Boolean);
  if (cleanPaths.length === 0) return { ok: true, failedPaths: [] };

  const { error } = await supabase.storage.from(bucket).remove(cleanPaths);
  if (error) {
    saveFailedDeletes(bucket, cleanPaths);
    return { ok: false, failedPaths: cleanPaths, error };
  }

  for (const p of cleanPaths) {
    signedUrlCache.delete(`${bucket}:${p}`);
  }
  return { ok: true, failedPaths: [] };
}

function getPendingDeletes() {
  try {
    return JSON.parse(localStorage.getItem(PENDING_DELETE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveFailedDeletes(bucket, paths) {
  const pending = getPendingDeletes();
  const existing = new Set(pending.map((item) => `${item.bucket}:${item.path}`));
  for (const path of paths) {
    if (!existing.has(`${bucket}:${path}`)) {
      pending.push({ bucket, path });
    }
  }
  localStorage.setItem(PENDING_DELETE_KEY, JSON.stringify(pending));
}

/**
 * Retries any previously failed storage cleanup operations.
 */
export async function retryPendingStorageDeletes() {
  const pending = getPendingDeletes();
  if (pending.length === 0) return { ok: true, retried: 0 };

  const byBucket = new Map();
  for (const item of pending) {
    if (!byBucket.has(item.bucket)) byBucket.set(item.bucket, []);
    byBucket.get(item.bucket).push(item.path);
  }

  const remaining = [];
  for (const [bucket, paths] of byBucket.entries()) {
    const { error } = await supabase.storage.from(bucket).remove(paths);
    if (error) {
      for (const path of paths) remaining.push({ bucket, path });
    }
  }

  localStorage.setItem(PENDING_DELETE_KEY, JSON.stringify(remaining));
  return { ok: remaining.length === 0, remainingCount: remaining.length };
}
