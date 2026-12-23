/**
 * Dictator Notes — Settings Page Controller
 * Handles Profile details & private avatar upload, Light/Dark theme toggle,
 * Notification preferences, Account password reset/logout, and Sample Data loading.
 */

import { supabase, STORAGE_BUCKETS, UPLOAD_LIMITS, getPageRedirectUrl } from './supabase-config.js';
import {
  logoutUser,
  requireAuth,
  updateCachedPreferences,
  updateCachedProfile,
} from './auth-guard.js';
import { refreshHeaderAvatar, refreshHeaderName, renderAppLayout } from './layout.js';
import { getSignedUrl, removeStorageObjects, uploadAvatarImage, validateImageFile } from './storage.js';
import {
  getBrowserNotificationStatus,
  requestBrowserNotificationPermission,
  updateNotificationPreferences,
} from './notifications.js';
import { loadSampleDataForUser } from './sample-data.js';
import {
  applyTheme,
  escapeHtml,
  formatErrorMessage,
  getInitials,
  getSavedTheme,
  setButtonLoading,
  showToast,
} from './utils.js';

let auth = null;

async function initSettings() {
  auth = await requireAuth();
  if (!auth) return;

  await renderAppLayout({ activePage: 'settings', pageTitle: 'Settings', auth });

  await populateProfileSection();
  wireAppearanceSection();
  wireNotificationsSection();
  wireAccountSection();
}

async function populateProfileSection() {
  const fullNameInput = document.getElementById('settings-full-name');
  const emailInput = document.getElementById('settings-email');
  const avatarPreview = document.getElementById('settings-avatar-preview');
  const avatarInput = document.getElementById('settings-avatar-input');
  const uploadBtn = document.getElementById('upload-avatar-btn');
  const profileForm = document.getElementById('profile-settings-form');
  const saveProfileBtn = document.getElementById('save-profile-btn');

  const name = auth.profile?.full_name || '';
  fullNameInput.value = name;
  emailInput.value = auth.user?.email || '';

  const renderPreview = async (path, displayName) => {
    if (!path) {
      avatarPreview.textContent = getInitials(displayName, auth.user?.email);
      return;
    }
    const url = await getSignedUrl(STORAGE_BUCKETS.AVATARS, path);
    if (url) {
      avatarPreview.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(displayName || 'Profile picture')}" />`;
    } else {
      avatarPreview.textContent = getInitials(displayName, auth.user?.email);
    }
  };

  await renderPreview(auth.profile?.avatar_path, name);

  profileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newName = fullNameInput.value.trim();
    if (newName.length < 2) {
      showToast('Please enter a valid full name (at least 2 characters).', 'warning');
      return;
    }

    setButtonLoading(saveProfileBtn, true, 'Saving...');
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ full_name: newName })
        .eq('id', auth.user.id);
      if (error) throw error;

      updateCachedProfile({ full_name: newName });
      refreshHeaderName(newName);
      if (!auth.profile?.avatar_path) {
        avatarPreview.textContent = getInitials(newName, auth.user?.email);
        refreshHeaderAvatar(null, newName, auth.user?.email);
      }
      showToast('Profile updated successfully.', 'success');
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
    } finally {
      setButtonLoading(saveProfileBtn, false);
    }
  });

  uploadBtn?.addEventListener('click', () => avatarInput.click());
  avatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const check = validateImageFile(file, UPLOAD_LIMITS.AVATAR_MAX_BYTES);
    if (!check.valid) {
      showToast(check.error, 'error');
      avatarInput.value = '';
      return;
    }

    setButtonLoading(uploadBtn, true, 'Uploading...');
    const oldPath = auth.profile?.avatar_path;
    try {
      const newPath = await uploadAvatarImage(auth.user.id, file);
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_path: newPath })
        .eq('id', auth.user.id);
      if (error) {
        await removeStorageObjects(STORAGE_BUCKETS.AVATARS, [newPath]);
        throw error;
      }

      if (oldPath && oldPath !== newPath) {
        await removeStorageObjects(STORAGE_BUCKETS.AVATARS, [oldPath]);
      }

      updateCachedProfile({ avatar_path: newPath });
      await renderPreview(newPath, fullNameInput.value.trim());
      await refreshHeaderAvatar(newPath, fullNameInput.value.trim(), auth.user?.email);
      showToast('Profile picture updated.', 'success');
    } catch (err) {
      showToast(formatErrorMessage(err, 'Unable to upload profile picture.'), 'error');
    } finally {
      avatarInput.value = '';
      setButtonLoading(uploadBtn, false);
    }
  });
}

function wireAppearanceSection() {
  const toggle = document.getElementById('dark-mode-toggle');
  const label = document.getElementById('theme-current-label');

  const syncThemeUI = (theme) => {
    if (toggle) toggle.checked = theme === 'dark';
    if (label) label.textContent = theme === 'dark' ? 'Dark mode active' : 'Light mode active';
  };

  syncThemeUI(getSavedTheme());

  toggle?.addEventListener('change', async () => {
    const newTheme = toggle.checked ? 'dark' : 'light';
    applyTheme(newTheme);
    syncThemeUI(newTheme);

    try {
      const { error } = await supabase
        .from('user_preferences')
        .upsert({ user_id: auth.user.id, theme: newTheme }, { onConflict: 'user_id' });
      if (error) throw error;
      updateCachedPreferences({ theme: newTheme });
      showToast(`Switched to ${newTheme} mode.`, 'success');
    } catch (err) {
      showToast('Theme saved locally, but failed to sync to cloud.', 'warning');
    }
  });
}

function wireNotificationsSection() {
  const inAppToggle = document.getElementById('in-app-notif-toggle');
  const browserToggle = document.getElementById('browser-notif-toggle');
  const permBadge = document.getElementById('browser-perm-badge');
  const enableBtn = document.getElementById('request-browser-perm-btn');

  if (inAppToggle) inAppToggle.checked = auth.preferences?.in_app_notifications !== false;
  if (browserToggle) browserToggle.checked = auth.preferences?.browser_notifications === true;

  const updatePermStatus = () => {
    const st = getBrowserNotificationStatus();
    if (!permBadge) return;
    if (st === 'granted') {
      permBadge.className = 'badge badge-success';
      permBadge.textContent = 'Allowed';
      enableBtn?.classList.add('hidden');
    } else if (st === 'denied') {
      permBadge.className = 'badge badge-danger';
      permBadge.textContent = 'Blocked';
      enableBtn?.classList.add('hidden');
    } else if (st === 'unsupported') {
      permBadge.className = 'badge badge-neutral';
      permBadge.textContent = 'Unsupported';
      enableBtn?.classList.add('hidden');
    } else {
      permBadge.className = 'badge badge-warning';
      permBadge.textContent = 'Not Requested';
      enableBtn?.classList.remove('hidden');
    }
  };
  updatePermStatus();

  inAppToggle?.addEventListener('change', async () => {
    const enabled = inAppToggle.checked;
    try {
      const { error } = await supabase
        .from('user_preferences')
        .upsert({ user_id: auth.user.id, in_app_notifications: enabled }, { onConflict: 'user_id' });
      if (error) throw error;
      updateCachedPreferences({ in_app_notifications: enabled });
      updateNotificationPreferences({ in_app_notifications: enabled });
      showToast(`In-app reminder alerts ${enabled ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      inAppToggle.checked = !enabled;
      showToast(formatErrorMessage(err), 'error');
    }
  });

  enableBtn?.addEventListener('click', async () => {
    const result = await requestBrowserNotificationPermission();
    updatePermStatus();
    if (result === 'granted') {
      browserToggle.checked = true;
      await saveBrowserPref(true);
    } else {
      showToast('Permission not granted by browser.', 'warning');
    }
  });

  browserToggle?.addEventListener('change', async () => {
    const wantEnable = browserToggle.checked;
    if (wantEnable && getBrowserNotificationStatus() !== 'granted') {
      const result = await requestBrowserNotificationPermission();
      updatePermStatus();
      if (result !== 'granted') {
        browserToggle.checked = false;
        showToast('Please allow browser notifications first.', 'warning');
        return;
      }
    }
    await saveBrowserPref(wantEnable);
  });

  async function saveBrowserPref(enabled) {
    try {
      const { error } = await supabase
        .from('user_preferences')
        .upsert({ user_id: auth.user.id, browser_notifications: enabled }, { onConflict: 'user_id' });
      if (error) throw error;
      updateCachedPreferences({ browser_notifications: enabled });
      updateNotificationPreferences({ browser_notifications: enabled });
      showToast(`Browser notifications ${enabled ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
    }
  }
}

function wireAccountSection() {
  const resetBtn = document.getElementById('settings-reset-pw-btn');
  const logoutBtn = document.getElementById('settings-logout-btn');
  const sampleBtn = document.getElementById('settings-sample-data-btn');

  resetBtn?.addEventListener('click', async () => {
    setButtonLoading(resetBtn, true, 'Sending...');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(auth.user.email, {
        redirectTo: getPageRedirectUrl('reset-password.html'),
      });
      if (error) throw error;
      showToast(`Password reset email sent to ${auth.user.email}.`, 'success');
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
    } finally {
      setButtonLoading(resetBtn, false);
    }
  });

  sampleBtn?.addEventListener('click', async () => {
    setButtonLoading(sampleBtn, true, 'Loading...');
    try {
      const res = await loadSampleDataForUser(auth.user.id);
      const added = res.createdNotes + res.createdParticipants + res.createdReminders;
      showToast(
        added > 0
          ? `Added ${res.createdNotes} notes, ${res.createdParticipants} participants, and ${res.createdReminders} reminders.`
          : 'Sample data is already present in your account.',
        added > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
    } finally {
      setButtonLoading(sampleBtn, false);
    }
  });

  logoutBtn?.addEventListener('click', () => logoutUser());
}

initSettings();
