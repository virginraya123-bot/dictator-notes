/**
 * Dictator Notes — Authentication Guard
 * Protects private application pages so private data is never rendered
 * until the user's Supabase session has been verified.
 */

import { supabase, isSupabaseConfigured, getSetupBannerHtml } from './supabase-config.js';
import { applyTheme, initTheme } from './utils.js';

let cachedContext = null;
let authSubscription = null;

/**
 * Ensures the user is authenticated.
 * Redirects to login.html if unauthenticated or if the session expires.
 * Returns { user, session, profile, preferences }.
 */
export async function requireAuth() {
  initTheme();

  if (!isSupabaseConfigured()) {
    hideOverlay();
    const content = document.getElementById('page-content') || document.body;
    content.insertAdjacentHTML('afterbegin', getSetupBannerHtml());
    const shell = document.querySelector('.app-shell');
    if (shell) shell.classList.remove('is-loading');
    return null;
  }

  if (cachedContext) return cachedContext;

  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data?.session?.user) {
      redirectToLogin();
      return null;
    }

    const session = data.session;
    const user = session.user;

    // Load profile & user preferences in parallel
    const [profileRes, prefsRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, avatar_path, created_at, updated_at')
        .eq('id', user.id)
        .maybeSingle(),
      supabase
        .from('user_preferences')
        .select('user_id, theme, in_app_notifications, browser_notifications')
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);

    let profile = profileRes.data;
    if (!profile) {
      const fallbackName =
        user.user_metadata?.full_name ||
        (user.email ? user.email.split('@')[0] : 'User');
      const { data: created } = await supabase
        .from('profiles')
        .upsert({ id: user.id, full_name: fallbackName }, { onConflict: 'id' })
        .select('id, full_name, avatar_path, created_at, updated_at')
        .maybeSingle();
      profile = created || { id: user.id, full_name: fallbackName, avatar_path: null };
    }

    let preferences = prefsRes.data;
    if (!preferences) {
      const { data: createdPrefs } = await supabase
        .from('user_preferences')
        .upsert(
          {
            user_id: user.id,
            theme: localStorage.getItem('notespace-theme') || 'light',
            in_app_notifications: true,
            browser_notifications: false,
          },
          { onConflict: 'user_id' }
        )
        .select('user_id, theme, in_app_notifications, browser_notifications')
        .maybeSingle();
      preferences = createdPrefs || {
        user_id: user.id,
        theme: 'light',
        in_app_notifications: true,
        browser_notifications: false,
      };
    }

    // Apply user's saved theme preference
    if (preferences.theme) {
      applyTheme(preferences.theme);
    }

    cachedContext = { user, session, profile, preferences };

    // Monitor session expiration & logout events
    if (!authSubscription) {
      const { data: listener } = supabase.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') {
          cachedContext = null;
          redirectToLogin('signed_out');
        }
      });
      authSubscription = listener?.subscription || null;
      window.addEventListener('beforeunload', () => {
        if (authSubscription) authSubscription.unsubscribe();
      });
    }

    const shell = document.querySelector('.app-shell');
    if (shell) shell.classList.remove('is-loading');
    hideOverlay();

    return cachedContext;
  } catch (err) {
    console.error('Authentication check failed:', err.message);
    redirectToLogin('expired');
    return null;
  }
}

export function getCachedAuth() {
  return cachedContext;
}

export function updateCachedProfile(partial) {
  if (cachedContext && cachedContext.profile) {
    cachedContext.profile = { ...cachedContext.profile, ...partial };
  }
}

export function updateCachedPreferences(partial) {
  if (cachedContext && cachedContext.preferences) {
    cachedContext.preferences = { ...cachedContext.preferences, ...partial };
  }
}

function hideOverlay() {
  const overlay = document.getElementById('auth-checking-overlay');
  if (overlay) overlay.remove();
}

function redirectToLogin(reason = '') {
  const currentPage = window.location.pathname.split('/').pop() || 'dashboard.html';
  const params = new URLSearchParams();
  if (currentPage && currentPage !== 'login.html') {
    params.set('next', currentPage + window.location.search);
  }
  if (reason) params.set('reason', reason);
  const qs = params.toString();
  window.location.replace(`login.html${qs ? `?${qs}` : ''}`);
}

/**
 * Signs out the current user and clears cached state.
 */
export async function logoutUser() {
  cachedContext = null;
  if (supabase) {
    await supabase.auth.signOut();
  }
  window.location.replace('login.html');
}
