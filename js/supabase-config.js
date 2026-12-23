/**
 * Dictator Notes — Supabase Configuration
 * ----------------------------------------------------------------------------
 * Replace the two placeholder values below with your own Supabase project's
 * PUBLIC values found in: Supabase Dashboard -> Project Settings -> API.
 *
 * SECURITY NOTE:
 * - Only put the Project URL and the PUBLIC anon / publishable key here.
 * - Because this is a static frontend site, this public key is visible to the
 *   browser. Your user data is protected by PostgreSQL Row Level Security (RLS)
 *   defined in supabase/schema.sql.
 * - NEVER put the `service_role` key or any database password in frontend code.
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';

export const SUPABASE_URL = 'https://czwapvvhmuplpgnmuyar.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_jwiJ9TcG3KdHJ_Wq-ozxVA_N5vsoPTm';

// Storage bucket names (must match supabase/schema.sql)
export const STORAGE_BUCKETS = {
  NOTE_IMAGES: 'note-images',
  AVATARS: 'avatars',
};

// Upload limits
export const UPLOAD_LIMITS = {
  NOTE_IMAGE_MAX_BYTES: 5 * 1024 * 1024, // 5 MB
  AVATAR_MAX_BYTES: 2 * 1024 * 1024,     // 2 MB
  ALLOWED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  ALLOWED_EXTENSIONS: ['jpg', 'jpeg', 'png', 'webp'],
};

/**
 * Returns true if the developer has replaced the placeholder values.
 */
export function isSupabaseConfigured() {
  const urlValid =
    typeof SUPABASE_URL === 'string' &&
    SUPABASE_URL.startsWith('https://') &&
    !SUPABASE_URL.includes('YOUR_PROJECT_ID');
  const keyValid =
    typeof SUPABASE_ANON_KEY === 'string' &&
    SUPABASE_ANON_KEY.trim().length > 20 &&
    !SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY');
  return urlValid && keyValid;
}

/**
 * Initialized Supabase client (null when config placeholders are not yet set).
 */
export const supabase = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'notespace-auth-session',
      },
    })
  : null;

/**
 * Helper to return a clear setup error message if Supabase is not configured.
 */
export function getSetupBannerHtml() {
  return `
    <div class="setup-banner" role="alert">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;margin-top:2px;">
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
        <line x1="12" y1="9" x2="12" y2="13"/>
        <line x1="12" y1="17" x2="12.01" y2="17"/>
      </svg>
      <div>
        <strong>Supabase setup required:</strong>
        Open <code>js/supabase-config.js</code> and add your Supabase Project URL and public anon/publishable key,
        then run <code>supabase/schema.sql</code> in the Supabase SQL Editor. See <code>README.md</code> for step-by-step instructions.
      </div>
    </div>
  `;
}

/**
 * Builds an absolute redirect URL for Supabase Auth emails (works locally & on static hosts).
 */
export function getPageRedirectUrl(pageFile) {
  const base = window.location.href.split('?')[0].split('#')[0];
  const dir = base.substring(0, base.lastIndexOf('/') + 1);
  return `${dir}${pageFile}`;
}
