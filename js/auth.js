/**
 * Dictator Notes — Authentication Page Controller
 * Powers login.html, register.html, forgot-password.html, and reset-password.html.
 */

import {
  supabase,
  isSupabaseConfigured,
  getSetupBannerHtml,
  getPageRedirectUrl,
} from './supabase-config.js';
import {
  escapeHtml,
  formatErrorMessage,
  initTheme,
  isValidEmail,
  setButtonLoading,
} from './utils.js';
import { icon } from './icons.js';

const MIN_PASSWORD_LENGTH = 6;

initTheme();

// Render setup banner if placeholders haven't been replaced
const bannerSlot = document.getElementById('setup-banner-slot');
if (bannerSlot && !isSupabaseConfigured()) {
  bannerSlot.innerHTML = getSetupBannerHtml();
}

// Wire password visibility toggles
document.querySelectorAll('.password-toggle-btn').forEach((btn) => {
  btn.innerHTML = icon('eye', 18);
  btn.addEventListener('click', () => {
    const targetId = btn.dataset.target;
    const input = document.getElementById(targetId);
    if (!input) return;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.innerHTML = icon(showing ? 'eye' : 'eyeOff', 18);
    btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  });
});

function showAuthAlert(message, type = 'error') {
  const box = document.getElementById('auth-alert');
  if (!box) return;
  const iconName = type === 'success' ? 'checkCircle' : 'alertCircle';
  box.className = `alert alert-${type}`;
  box.innerHTML = `${icon(iconName, 19)}<div>${escapeHtml(message)}</div>`;
  box.classList.remove('hidden');
}

function clearAuthAlert() {
  const box = document.getElementById('auth-alert');
  if (box) box.classList.add('hidden');
}

function getSafeNextUrl() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');
  if (next && !next.startsWith('http') && !next.startsWith('//') && !next.includes(':')) {
    return next;
  }
  return 'dashboard.html';
}

const pageType = document.body.dataset.authPage;

// Redirect already-authenticated users away from login/register/forgot pages
async function redirectIfAuthenticated() {
  if (!supabase || pageType === 'reset') return;
  const { data } = await supabase.auth.getSession();
  if (data?.session?.user) {
    window.location.replace(getSafeNextUrl());
  }
}

/* ============================================================================
   1. LOGIN PAGE
   ============================================================================ */
if (pageType === 'login') {
  redirectIfAuthenticated();

  const reason = new URLSearchParams(window.location.search).get('reason');
  if (reason === 'expired') {
    showAuthAlert('Your session expired. Please sign in again.', 'warning');
  } else if (reason === 'signed_out') {
    showAuthAlert('You have been logged out successfully.', 'success');
  }

  const form = document.getElementById('login-form');
  const submitBtn = document.getElementById('login-submit-btn');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();

    if (!supabase) {
      showAuthAlert('Supabase is not configured yet. Update js/supabase-config.js first.');
      return;
    }

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!email || !password) {
      showAuthAlert('Please enter both your email address and password.');
      return;
    }
    if (!isValidEmail(email)) {
      showAuthAlert('Please enter a valid email address.');
      return;
    }

    setButtonLoading(submitBtn, true, 'Signing in...');
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        showAuthAlert(formatErrorMessage(error, 'Unable to sign in. Please try again.'));
        return;
      }
      window.location.replace(getSafeNextUrl());
    } catch (err) {
      showAuthAlert(formatErrorMessage(err));
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

/* ============================================================================
   2. REGISTER PAGE
   ============================================================================ */
if (pageType === 'register') {
  redirectIfAuthenticated();

  const form = document.getElementById('register-form');
  const submitBtn = document.getElementById('register-submit-btn');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();

    if (!supabase) {
      showAuthAlert('Supabase is not configured yet. Update js/supabase-config.js first.');
      return;
    }

    const fullName = document.getElementById('full-name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirmPassword = document.getElementById('confirm-password').value;

    if (!fullName || !email || !password || !confirmPassword) {
      showAuthAlert('Please fill in all required fields.');
      return;
    }
    if (fullName.length < 2) {
      showAuthAlert('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!isValidEmail(email)) {
      showAuthAlert('Please enter a valid email address.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      showAuthAlert(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (password !== confirmPassword) {
      showAuthAlert('Password and confirm password do not match.');
      return;
    }

    setButtonLoading(submitBtn, true, 'Creating account...');
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          emailRedirectTo: getPageRedirectUrl('login.html'),
        },
      });

      if (error) {
        showAuthAlert(formatErrorMessage(error, 'Unable to create account.'));
        return;
      }

      // If Supabase returned an active session (email confirmation disabled), enter dashboard
      if (data?.session) {
        window.location.replace('dashboard.html');
        return;
      }

      // Email confirmation enabled: guide the user clearly
      form.reset();
      showAuthAlert(
        `Account created! Please check ${email} for a confirmation link before logging in.`,
        'success'
      );
    } catch (err) {
      showAuthAlert(formatErrorMessage(err));
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

/* ============================================================================
   3. FORGOT PASSWORD PAGE
   ============================================================================ */
if (pageType === 'forgot') {
  const form = document.getElementById('forgot-form');
  const submitBtn = document.getElementById('forgot-submit-btn');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();

    if (!supabase) {
      showAuthAlert('Supabase is not configured yet. Update js/supabase-config.js first.');
      return;
    }

    const email = document.getElementById('email').value.trim();
    if (!email) {
      showAuthAlert('Please enter your email address.');
      return;
    }
    if (!isValidEmail(email)) {
      showAuthAlert('Please enter a valid email address.');
      return;
    }

    setButtonLoading(submitBtn, true, 'Sending reset link...');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: getPageRedirectUrl('reset-password.html'),
      });
      if (error) {
        showAuthAlert(formatErrorMessage(error));
        return;
      }
      showAuthAlert(
        'If an account exists for that email, a password reset link has been sent. Please check your inbox and spam folder.',
        'success'
      );
      form.reset();
    } catch (err) {
      showAuthAlert(formatErrorMessage(err));
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

/* ============================================================================
   4. RESET PASSWORD PAGE
   ============================================================================ */
if (pageType === 'reset') {
  const form = document.getElementById('reset-form');
  const submitBtn = document.getElementById('reset-submit-btn');
  const stateMsg = document.getElementById('recovery-status');
  let recoveryReady = false;

  async function initRecoverySession() {
    if (!supabase) {
      showAuthAlert('Supabase is not configured yet. Update js/supabase-config.js first.');
      return;
    }

    // Listen for PASSWORD_RECOVERY event dispatched by Supabase when parsing the URL hash/code
    supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && session)) {
        recoveryReady = true;
        if (stateMsg) stateMsg.classList.add('hidden');
        form?.classList.remove('hidden');
      }
    });

    // Also check if session was already established during client init
    const { data } = await supabase.auth.getSession();
    if (data?.session) {
      recoveryReady = true;
      if (stateMsg) stateMsg.classList.add('hidden');
      form?.classList.remove('hidden');
    } else if (stateMsg) {
      stateMsg.textContent =
        'No active password recovery session found. Please open the reset link from your email or request a new link below.';
    }
  }

  initRecoverySession();

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();

    if (!recoveryReady) {
      showAuthAlert('Password recovery session is invalid or expired. Request a new reset link.');
      return;
    }

    const password = document.getElementById('new-password').value;
    const confirmPassword = document.getElementById('confirm-new-password').value;

    if (!password || !confirmPassword) {
      showAuthAlert('Please fill in both password fields.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      showAuthAlert(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (password !== confirmPassword) {
      showAuthAlert('Passwords do not match.');
      return;
    }

    setButtonLoading(submitBtn, true, 'Updating password...');
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        showAuthAlert(formatErrorMessage(error));
        return;
      }
      showAuthAlert('Password updated successfully! Redirecting to dashboard...', 'success');
      form.reset();
      setTimeout(() => {
        window.location.replace('dashboard.html');
      }, 1500);
    } catch (err) {
      showAuthAlert(formatErrorMessage(err));
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}
