/**
 * Dictator Notes — Reminders Page Controller
 * Organizes reminders into mutually exclusive sections:
 * Overdue, Due Today, Upcoming, and Completed.
 */

import { supabase } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import {
  getBrowserNotificationStatus,
  refreshNotifications,
  requestBrowserNotificationPermission,
} from './notifications.js';
import {
  confirmDialog,
  escapeHtml,
  formatDate,
  formatErrorMessage,
  formatTime,
  getTodayDateInputValue,
  isSameLocalDay,
  localDateTimeToISO,
  openModal,
  setButtonLoading,
  showToast,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from './utils.js';
import { icon } from './icons.js';

let auth = null;
let allReminders = [];
let userNotes = [];

async function initReminders() {
  auth = await requireAuth();
  if (!auth) return;

  await renderAppLayout({ activePage: 'reminders', pageTitle: 'Reminders', auth });

  document.getElementById('new-reminder-btn')?.addEventListener('click', () => openReminderModal());
  renderBrowserNotifBanner();

  await Promise.all([loadUserNotes(), loadReminders()]);
}

function renderBrowserNotifBanner() {
  const slot = document.getElementById('browser-notif-banner');
  if (!slot) return;

  const status = getBrowserNotificationStatus();
  if (status === 'unsupported') {
    slot.innerHTML = `
      <div class="notif-banner">
        <span>In-app reminder alerts work while Dictator Notes is open. Your browser does not support desktop notifications.</span>
      </div>
    `;
  } else if (status === 'default') {
    slot.innerHTML = `
      <div class="notif-banner">
        <span>Enable browser notifications to get alerts while Dictator Notes is open in a background tab (timers may be delayed by the browser).</span>
        <button type="button" class="btn btn-sm btn-primary" id="enable-browser-notif-btn">Enable Browser Alerts</button>
      </div>
    `;
    document.getElementById('enable-browser-notif-btn')?.addEventListener('click', async () => {
      const result = await requestBrowserNotificationPermission();
      if (result === 'granted') {
        await supabase
          .from('user_preferences')
          .update({ browser_notifications: true })
          .eq('user_id', auth.user.id);
        auth.preferences.browser_notifications = true;
        showToast('Browser notifications enabled!', 'success');
      } else {
        showToast('Browser notification permission was denied.', 'warning');
      }
      renderBrowserNotifBanner();
    });
  } else if (status === 'denied') {
    slot.innerHTML = `
      <div class="notif-banner" style="background:var(--warning-bg);color:var(--warning-dark);border-color:#FDE68A;">
        <span>Browser notifications are blocked in your browser settings. You will still receive in-app toast & bell alerts while Dictator Notes is open.</span>
      </div>
    `;
  } else {
    slot.innerHTML = '';
  }
}

async function loadUserNotes() {
  const { data } = await supabase
    .from('notes')
    .select('id, title')
    .eq('user_id', auth.user.id)
    .order('updated_at', { ascending: false })
    .limit(200);
  userNotes = data || [];
}

async function loadReminders() {
  try {
    const { data, error } = await supabase
      .from('reminders')
      .select('id, title, description, due_at, priority, is_completed, linked_note_id, notified_at, created_at')
      .eq('user_id', auth.user.id)
      .order('due_at', { ascending: true });

    if (error) throw error;
    allReminders = data || [];
    categorizeAndRender();
    refreshNotifications();
  } catch (err) {
    showToast(formatErrorMessage(err, 'Unable to load reminders.'), 'error');
  }
}

/**
 * Splits reminders into 4 MUTUALLY EXCLUSIVE buckets so none is counted twice:
 * 1. Completed (is_completed === true)
 * 2. Overdue (incomplete AND due_at < now)
 * 3. Due Today (incomplete AND due_at >= now AND same local calendar day as today)
 * 4. Upcoming (incomplete AND due_at > end of today)
 */
function categorizeAndRender() {
  const now = new Date();
  const overdue = [];
  const dueToday = [];
  const upcoming = [];
  const completed = [];

  for (const rem of allReminders) {
    if (rem.is_completed) {
      completed.push(rem);
      continue;
    }
    const due = new Date(rem.due_at);
    if (due.getTime() < now.getTime()) {
      overdue.push(rem);
    } else if (isSameLocalDay(due, now)) {
      dueToday.push(rem);
    } else {
      upcoming.push(rem);
    }
  }

  document.getElementById('count-overdue').textContent = String(overdue.length);
  document.getElementById('count-today').textContent = String(dueToday.length);
  document.getElementById('count-upcoming').textContent = String(upcoming.length);
  document.getElementById('count-completed').textContent = String(completed.length);

  document.getElementById('badge-overdue').textContent = String(overdue.length);
  document.getElementById('badge-today').textContent = String(dueToday.length);
  document.getElementById('badge-upcoming').textContent = String(upcoming.length);
  document.getElementById('badge-completed').textContent = String(completed.length);

  renderSection('list-overdue', overdue, 'No overdue reminders. Great job!');
  renderSection('list-today', dueToday, 'Nothing else due today.');
  renderSection('list-upcoming', upcoming, 'No upcoming reminders scheduled.');
  renderSection('list-completed', completed, 'Completed reminders will appear here.');

  // Hide empty secondary sections only when completely empty on first visit
  const emptyAll = document.getElementById('reminders-empty-all');
  const sectionsWrap = document.getElementById('reminders-sections-wrap');
  if (allReminders.length === 0) {
    emptyAll?.classList.remove('hidden');
    sectionsWrap?.classList.add('hidden');
  } else {
    emptyAll?.classList.add('hidden');
    sectionsWrap?.classList.remove('hidden');
  }
}

function renderSection(containerId, items, emptyText) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = `<p style="color:var(--text-secondary);font-size:0.88rem;padding:0.4rem 0;">${escapeHtml(emptyText)}</p>`;
    return;
  }

  const noteMap = new Map(userNotes.map((n) => [n.id, n.title]));

  container.innerHTML = items
    .map((rem) => {
      const priorityClass =
        rem.priority === 'high' ? 'badge-danger'
        : rem.priority === 'medium' ? 'badge-warning'
        : 'badge-info';
      const linkedTitle = rem.linked_note_id ? noteMap.get(rem.linked_note_id) : null;

      return `
        <article class="reminder-card priority-${escapeHtml(rem.priority)} ${rem.is_completed ? 'is-completed' : ''}" data-rem-id="${escapeHtml(rem.id)}">
          <input
            type="checkbox"
            class="reminder-checkbox"
            data-toggle-id="${escapeHtml(rem.id)}"
            ${rem.is_completed ? 'checked' : ''}
            aria-label="${rem.is_completed ? 'Reopen' : 'Mark complete'}: ${escapeHtml(rem.title)}"
          />
          <div class="reminder-body">
            <div class="reminder-top">
              <div class="reminder-title">${escapeHtml(rem.title)}</div>
              <span class="badge ${priorityClass}">${escapeHtml(rem.priority[0].toUpperCase() + rem.priority.slice(1))}</span>
            </div>
            ${rem.description ? `<p class="reminder-desc">${escapeHtml(rem.description)}</p>` : ''}
            <div class="reminder-meta">
              <span class="reminder-meta-item">${icon('calendar', 14)} ${escapeHtml(formatDate(rem.due_at))}</span>
              <span class="reminder-meta-item">${icon('clock', 14)} ${escapeHtml(formatTime(rem.due_at))}</span>
              ${
                linkedTitle
                  ? `<a href="note-editor.html?id=${encodeURIComponent(rem.linked_note_id)}" class="reminder-note-link">${icon('link', 12)} ${escapeHtml(linkedTitle)}</a>`
                  : ''
              }
            </div>
            <div class="reminder-actions">
              <button type="button" class="btn btn-sm btn-ghost" data-edit-id="${escapeHtml(rem.id)}">${icon('edit', 14)} Edit</button>
              <button type="button" class="btn btn-sm btn-ghost" data-delete-id="${escapeHtml(rem.id)}" style="color:var(--danger);">${icon('trash', 14)} Delete</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-toggle-id]').forEach((chk) => {
    chk.addEventListener('change', async () => {
      const id = chk.dataset.toggleId;
      const completed = chk.checked;
      chk.disabled = true;
      try {
        const { error } = await supabase
          .from('reminders')
          .update({ is_completed: completed })
          .eq('id', id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast(completed ? 'Reminder completed!' : 'Reminder reopened.', 'success');
        await loadReminders();
      } catch (err) {
        chk.checked = !completed;
        chk.disabled = false;
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });

  container.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rem = allReminders.find((r) => r.id === btn.dataset.editId);
      if (rem) openReminderModal(rem);
    });
  });

  container.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rem = allReminders.find((r) => r.id === btn.dataset.deleteId);
      if (!rem) return;
      const confirmed = await confirmDialog({
        title: 'Delete reminder?',
        message: `Delete "${rem.title}"? This action cannot be undone.`,
        confirmText: 'Delete',
        danger: true,
      });
      if (!confirmed) return;

      try {
        const { error } = await supabase
          .from('reminders')
          .delete()
          .eq('id', rem.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Reminder deleted.', 'success');
        await loadReminders();
      } catch (err) {
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });
}

function openReminderModal(existing = null) {
  const defaultDate = existing ? toLocalDateInputValue(existing.due_at) : getTodayDateInputValue();
  const defaultTime = existing ? toLocalTimeInputValue(existing.due_at) : toLocalTimeInputValue();

  const noteOptions = userNotes
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}" ${existing?.linked_note_id === n.id ? 'selected' : ''}>${escapeHtml(n.title)}</option>`
    )
    .join('');

  const { overlay, close } = openModal({
    title: existing ? 'Edit Reminder' : 'Create Reminder',
    bodyHtml: `
      <form id="reminder-modal-form">
        <div class="alert alert-error hidden" id="rem-modal-err"></div>
        <div class="form-group">
          <label class="form-label" for="rem-title">Title <span class="required">*</span></label>
          <input type="text" id="rem-title" class="form-control" maxlength="200" value="${escapeHtml(existing?.title || '')}" placeholder="e.g., Submit DBMS Assignment" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="rem-desc">Description</label>
          <textarea id="rem-desc" class="form-control" maxlength="1000" placeholder="Optional details...">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="rem-date">Date <span class="required">*</span></label>
            <input type="date" id="rem-date" class="form-control" value="${escapeHtml(defaultDate)}" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="rem-time">Time <span class="required">*</span></label>
            <input type="time" id="rem-time" class="form-control" value="${escapeHtml(defaultTime)}" required />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="rem-priority">Priority</label>
            <select id="rem-priority" class="form-control">
              <option value="low" ${existing?.priority === 'low' ? 'selected' : ''}>Low</option>
              <option value="medium" ${!existing || existing?.priority === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="high" ${existing?.priority === 'high' ? 'selected' : ''}>High</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="rem-note">Linked Note (optional)</label>
            <select id="rem-note" class="form-control">
              <option value="">None</option>
              ${noteOptions}
            </select>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline modal-cancel-btn">Cancel</button>
      <button type="submit" form="reminder-modal-form" class="btn btn-primary" id="rem-save-btn">${existing ? 'Save Changes' : 'Create Reminder'}</button>
    `,
  });

  overlay.querySelector('.modal-cancel-btn').addEventListener('click', close);
  const saveBtn = overlay.querySelector('#rem-save-btn');
  const errBox = overlay.querySelector('#rem-modal-err');

  overlay.querySelector('#reminder-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const title = overlay.querySelector('#rem-title').value.trim();
    const description = overlay.querySelector('#rem-desc').value.trim();
    const dateVal = overlay.querySelector('#rem-date').value;
    const timeVal = overlay.querySelector('#rem-time').value;
    const priority = overlay.querySelector('#rem-priority').value;
    const linked_note_id = overlay.querySelector('#rem-note').value || null;

    if (!title) {
      errBox.textContent = 'Reminder title is required.';
      errBox.classList.remove('hidden');
      return;
    }

    const due_at = localDateTimeToISO(dateVal, timeVal);
    if (!due_at) {
      errBox.textContent = 'Please provide a valid date and time.';
      errBox.classList.remove('hidden');
      return;
    }

    setButtonLoading(saveBtn, true, 'Saving...');
    try {
      if (existing) {
        const { error } = await supabase
          .from('reminders')
          .update({ title, description, due_at, priority, linked_note_id })
          .eq('id', existing.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Reminder updated.', 'success');
      } else {
        const { error } = await supabase.from('reminders').insert({
          user_id: auth.user.id,
          title,
          description,
          due_at,
          priority,
          linked_note_id,
        });
        if (error) throw error;
        showToast('Reminder created.', 'success');
      }
      close();
      await loadReminders();
    } catch (err) {
      errBox.textContent = formatErrorMessage(err);
      errBox.classList.remove('hidden');
      setButtonLoading(saveBtn, false);
    }
  });
}

initReminders();
