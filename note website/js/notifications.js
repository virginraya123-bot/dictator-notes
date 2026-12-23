/**
 * Dictator Notes — In-App & Browser Reminder Notifications
 * Checks periodically for due reminders while the app is open, updates the
 * notification bell badge & list, prevents duplicate alerts for the same
 * occurrence, and cleans up its interval on page unload.
 */

import { supabase } from './supabase-config.js';
import { escapeHtml, formatDateTime, showToast } from './utils.js';
import { icon } from './icons.js';

const CHECK_INTERVAL_MS = 30 * 1000; // Check every 30 seconds
let pollTimer = null;
let notifiedIdsInMemory = new Set();
let activeNotifications = [];
let currentAuth = null;

/**
 * Starts the periodic due-reminder checker.
 */
export function startNotificationMonitor(authContext) {
  currentAuth = authContext;
  if (!supabase || !currentAuth?.user) return;

  stopNotificationMonitor();
  checkDueReminders();
  pollTimer = setInterval(checkDueReminders, CHECK_INTERVAL_MS);
  window.addEventListener('beforeunload', stopNotificationMonitor);
}

export function stopNotificationMonitor() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function updateNotificationPreferences(prefs) {
  if (currentAuth) {
    currentAuth.preferences = { ...currentAuth.preferences, ...prefs };
  }
}

/**
 * Returns browser notification support & permission status cleanly.
 */
export function getBrowserNotificationStatus() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission; // 'granted' | 'denied' | 'default'
}

/**
 * Requests browser notification permission ONLY after an explicit user action.
 */
export async function requestBrowserNotificationPermission() {
  const status = getBrowserNotificationStatus();
  if (status === 'unsupported') return 'unsupported';
  if (status === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return 'denied';
  }
}

/**
 * Queries incomplete reminders that are now due (due_at <= now).
 */
export async function checkDueReminders() {
  if (!supabase || !currentAuth?.user) return;

  try {
    const nowIso = new Date().toISOString();
    const { data: dueReminders, error } = await supabase
      .from('reminders')
      .select('id, title, description, due_at, priority, notified_at')
      .eq('user_id', currentAuth.user.id)
      .eq('is_completed', false)
      .lte('due_at', nowIso)
      .order('due_at', { ascending: false })
      .limit(20);

    if (error || !dueReminders) return;

    activeNotifications = dueReminders;
    renderNotificationBell();

    const inAppEnabled = currentAuth.preferences?.in_app_notifications !== false;
    const browserEnabled =
      currentAuth.preferences?.browser_notifications === true &&
      getBrowserNotificationStatus() === 'granted';

    for (const rem of dueReminders) {
      // Skip if already notified for this exact occurrence
      if (rem.notified_at || notifiedIdsInMemory.has(rem.id)) {
        continue;
      }

      notifiedIdsInMemory.add(rem.id);

      // Show in-app toast
      if (inAppEnabled) {
        showToast(
          `${rem.title} — due ${formatDateTime(rem.due_at)}`,
          rem.priority === 'high' ? 'warning' : 'info',
          {
            title: 'Reminder Due',
            duration: 7000,
            actionLabel: 'View Reminders',
            onAction: () => {
              window.location.href = 'reminders.html';
            },
          }
        );
      }

      // Show browser notification if granted and opted-in
      if (browserEnabled) {
        try {
          new Notification(`Dictator Notes Reminder: ${rem.title}`, {
            body: rem.description || `Due ${formatDateTime(rem.due_at)}`,
            icon: 'assets/images/favicon.svg',
            tag: `notespace-reminder-${rem.id}`,
          });
        } catch {
          // Ignore browser notification exceptions silently
        }
      }

      // Persist notified_at so reopening/refreshing won't re-alert for this occurrence
      await supabase
        .from('reminders')
        .update({ notified_at: new Date().toISOString() })
        .eq('id', rem.id)
        .eq('user_id', currentAuth.user.id);
    }
  } catch (err) {
    console.warn('Reminder check error:', err.message);
  }
}

/**
 * Updates the header notification bell badge and dropdown items.
 */
export function renderNotificationBell() {
  const badge = document.getElementById('notif-badge');
  const list = document.getElementById('notif-list');
  if (!badge || !list) return;

  const count = activeNotifications.length;
  if (count > 0) {
    badge.textContent = count > 9 ? '9+' : String(count);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (count === 0) {
    list.innerHTML = `
      <div style="padding:1.5rem 1rem;text-align:center;color:var(--text-secondary);font-size:0.86rem;">
        You're all caught up! No due reminders right now.
      </div>
    `;
    return;
  }

  list.innerHTML = activeNotifications
    .map((rem) => {
      const priorityClass =
        rem.priority === 'high' ? 'badge-danger'
        : rem.priority === 'medium' ? 'badge-warning'
        : 'badge-info';

      return `
        <a href="reminders.html" class="notif-item" style="color:inherit;">
          <span style="color:var(--warning-dark);margin-top:2px;flex-shrink:0;">${icon('clock', 16)}</span>
          <div class="notif-item-body">
            <div class="notif-item-title">${escapeHtml(rem.title)}</div>
            <div class="notif-item-meta">
              ${escapeHtml(formatDateTime(rem.due_at))}
              <span class="badge ${priorityClass}" style="margin-left:4px;padding:0.08rem 0.45rem;font-size:0.7rem;">
                ${escapeHtml(rem.priority)}
              </span>
            </div>
          </div>
        </a>
      `;
    })
    .join('');
}

export function refreshNotifications() {
  return checkDueReminders();
}
