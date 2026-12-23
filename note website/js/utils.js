/**
 * Dictator Notes — Shared Utilities
 * Escaping, safe Markdown preview, date/time formatting, CSV safety,
 * accessible modals, toasts, debounce, theme helpers, and error formatting.
 */

import { icon } from './icons.js';

export const DEFAULT_CATEGORIES = [
  'Study',
  'Personal',
  'Project',
  'Meeting',
  'Assignment',
  'Important',
  'Other',
];

/**
 * Escapes HTML special characters to prevent XSS attacks.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Converts a plain Markdown subset into SAFE HTML.
 * IMPORTANT: Escapes ALL raw HTML FIRST so user-entered scripts/tags can never render.
 */
export function renderMarkdownSafe(markdownText) {
  if (!markdownText || !markdownText.trim()) {
    return '<p style="color:var(--text-muted)">Nothing to preview yet.</p>';
  }

  const lines = escapeHtml(markdownText).split(/\r?\n/);
  const output = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      output.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      output.push('</ol>');
      inOl = false;
    }
  };

  const formatInline = (text) =>
    text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__(.+?)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/`([^`]+?)`/g, '<code style="background:var(--surface-muted);padding:1px 5px;border-radius:4px;">$1</code>');

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (/^###\s+/.test(line)) {
      closeLists();
      output.push(`<h3>${formatInline(line.replace(/^###\s+/, ''))}</h3>`);
    } else if (/^##\s+/.test(line)) {
      closeLists();
      output.push(`<h2>${formatInline(line.replace(/^##\s+/, ''))}</h2>`);
    } else if (/^#\s+/.test(line)) {
      closeLists();
      output.push(`<h1>${formatInline(line.replace(/^#\s+/, ''))}</h1>`);
    } else if (/^[-*]\s+\[( |x|X)\]\s+/.test(line)) {
      if (inOl) { output.push('</ol>'); inOl = false; }
      if (!inUl) { output.push('<ul>'); inUl = true; }
      const checked = /^[-*]\s+\[(x|X)\]/.test(line);
      const label = line.replace(/^[-*]\s+\[( |x|X)\]\s+/, '');
      output.push(
        `<li class="md-check"><input type="checkbox" disabled ${checked ? 'checked' : ''} /><span>${formatInline(label)}</span></li>`
      );
    } else if (/^[-*]\s+/.test(line)) {
      if (inOl) { output.push('</ol>'); inOl = false; }
      if (!inUl) { output.push('<ul>'); inUl = true; }
      output.push(`<li>${formatInline(line.replace(/^[-*]\s+/, ''))}</li>`);
    } else if (/^\d+\.\s+/.test(line)) {
      if (inUl) { output.push('</ul>'); inUl = false; }
      if (!inOl) { output.push('<ol>'); inOl = true; }
      output.push(`<li>${formatInline(line.replace(/^\d+\.\s+/, ''))}</li>`);
    } else if (line.trim() === '') {
      closeLists();
      output.push('');
    } else {
      closeLists();
      output.push(`<p>${formatInline(line)}</p>`);
    }
  }

  closeLists();
  return output.join('\n');
}

/**
 * Strips simple Markdown markers for clean note card previews.
 */
export function stripMarkdown(text) {
  if (!text) return '';
  return String(text)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*]\s+\[( |x|X)\]\s+/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+?)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * UUID generator with safe fallback.
 */
export function generateId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Debounces rapid function calls (useful for search inputs).
 */
export function debounce(fn, delayMs = 280) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delayMs);
  };
}

/**
 * Date/Time Formatting (always in user's local timezone).
 */
export function formatDate(dateInput, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!dateInput) return '';
  const date = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? new Date(`${dateInput}T00:00:00`)
    : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, options);
}

export function formatTime(dateInput) {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(dateInput) {
  if (!dateInput) return '';
  return `${formatDate(dateInput)} · ${formatTime(dateInput)}`;
}

export function formatRelativeDate(dateInput) {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return formatDate(dateInput);
}

export function getTodayDateInputValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toLocalDateInputValue(isoString) {
  const d = isoString ? new Date(isoString) : new Date();
  if (Number.isNaN(d.getTime())) return getTodayDateInputValue();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalTimeInputValue(isoString) {
  const d = isoString ? new Date(isoString) : new Date(Date.now() + 3600 * 1000);
  if (Number.isNaN(d.getTime())) return '09:00';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function localDateTimeToISO(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const local = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(local.getTime())) return null;
  return local.toISOString();
}

export function isSameLocalDay(dateA, dateB) {
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  );
}

/**
 * Attendance Percentage formula used consistently across the entire app:
 * Attendance Percentage = ((Present + Late) / Total Marked) * 100
 */
export function calculateAttendanceStats(records) {
  const stats = {
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    totalMarked: 0,
    percentage: null,
  };

  for (const r of records || []) {
    if (r.status === 'present') stats.present += 1;
    else if (r.status === 'absent') stats.absent += 1;
    else if (r.status === 'late') stats.late += 1;
    else if (r.status === 'excused') stats.excused += 1;
  }

  stats.totalMarked = stats.present + stats.absent + stats.late + stats.excused;
  if (stats.totalMarked > 0) {
    stats.percentage = Math.round(((stats.present + stats.late) / stats.totalMarked) * 1000) / 10;
  }
  return stats;
}

/**
 * Safe CSV cell escaping: handles commas, quotes, newlines AND prevents
 * spreadsheet formula injection (=, +, -, @, tab, CR).
 */
export function csvEscapeSafe(value) {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Gets user initials for avatar fallback.
 */
export function getInitials(name, fallbackEmail = '') {
  const clean = (name || '').trim();
  if (clean) {
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (fallbackEmail) {
    return fallbackEmail.slice(0, 2).toUpperCase();
  }
  return 'NS';
}

/**
 * Validates email format.
 */
export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

/**
 * Converts technical errors into friendly, readable messages.
 */
export function formatErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (!err) return fallback;
  const msg = typeof err === 'string' ? err : err.message || err.error_description || '';
  const lower = msg.toLowerCase();

  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return 'Network error. Please check your internet connection and try again.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address first before logging in.';
  }
  if (lower.includes('user already registered')) {
    return 'An account with this email already exists. Try logging in instead.';
  }
  if (lower.includes('jwt expired') || lower.includes('session expired')) {
    return 'Your session has expired. Please log in again.';
  }
  if (lower.includes('duplicate key') || err.code === '23505') {
    return 'A duplicate record already exists. Please check for conflicting values.';
  }
  if (lower.includes('row-level security') || err.code === '42501') {
    return 'You do not have permission to perform this action.';
  }
  return msg || fallback;
}

/**
 * Disables a button and shows a small loading spinner while async work runs.
 */
export function setButtonLoading(button, isLoading, loadingText = 'Working...') {
  if (!button) return;
  if (isLoading) {
    if (!button.dataset.originalHtml) {
      button.dataset.originalHtml = button.innerHTML;
    }
    button.disabled = true;
    button.innerHTML = `<span class="spinner spinner-sm" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

/* ============================================================================
   Theme Management (Light / Dark)
   ============================================================================ */
const THEME_STORAGE_KEY = 'notespace-theme';

export function getSavedTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'dark' || saved === 'light') return saved;
  return 'light';
}

export function applyTheme(theme) {
  const valid = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', valid);
  localStorage.setItem(THEME_STORAGE_KEY, valid);
  return valid;
}

export function initTheme() {
  return applyTheme(getSavedTheme());
}

/* ============================================================================
   Toast Notifications
   ============================================================================ */
function ensureToastContainer() {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(container);
  }
  return container;
}

/**
 * Displays a toast notification.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} type
 * @param {{title?: string, duration?: number, actionLabel?: string, onAction?: Function}} options
 */
export function showToast(message, type = 'info', options = {}) {
  const { title = '', duration = 4200, actionLabel = '', onAction = null } = options;
  const container = ensureToastContainer();
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const iconName =
    type === 'success' ? 'checkCircle'
    : type === 'error' || type === 'warning' ? 'alertCircle'
    : 'bell';

  const iconColor =
    type === 'success' ? 'var(--success)'
    : type === 'error' ? 'var(--danger)'
    : type === 'warning' ? 'var(--warning)'
    : 'var(--info)';

  toast.innerHTML = `
    <span style="color:${iconColor};flex-shrink:0;margin-top:2px;">${icon(iconName, 19)}</span>
    <div class="toast-body">
      ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
      <div class="toast-message">${escapeHtml(message)}</div>
      ${actionLabel ? `<div class="toast-action"><button type="button" class="btn btn-sm btn-outline toast-action-btn">${escapeHtml(actionLabel)}</button></div>` : ''}
    </div>
    <button type="button" class="btn-icon btn-icon-sm toast-close-btn" aria-label="Dismiss notification">${icon('x', 15)}</button>
  `;

  const remove = () => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'opacity 160ms, transform 160ms';
    setTimeout(() => toast.remove(), 180);
  };

  toast.querySelector('.toast-close-btn').addEventListener('click', remove);
  if (actionLabel && typeof onAction === 'function') {
    toast.querySelector('.toast-action-btn').addEventListener('click', () => {
      onAction();
      remove();
    });
  }

  container.appendChild(toast);
  if (duration > 0) {
    setTimeout(remove, duration);
  }
  return toast;
}

/* ============================================================================
   Accessible Modal Dialogs
   ============================================================================ */
/**
 * Opens an accessible modal dialog. Returns { overlay, close }.
 */
export function openModal({ title = '', bodyHtml = '', footerHtml = '', size = '', onClose = null }) {
  const previousFocus = document.activeElement;
  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', title || 'Dialog');

  overlay.innerHTML = `
    <div class="modal-dialog ${size ? `modal-${size}` : ''}">
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button type="button" class="btn-icon btn-icon-sm modal-close-x" aria-label="Close dialog">${icon('x', 18)}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  let closed = false;
  const handleKeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', handleKeydown);
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
    if (typeof onClose === 'function') onClose();
  };

  overlay.querySelector('.modal-close-x').addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener('keydown', handleKeydown);
  document.body.appendChild(overlay);

  // Move focus to first focusable input/button inside modal
  const firstFocusable = overlay.querySelector('input, textarea, select, button.btn-primary, button');
  if (firstFocusable) firstFocusable.focus();

  return { overlay, close };
}

/**
 * Displays a confirmation modal and resolves to true (confirmed) or false (cancelled).
 */
export function confirmDialog({
  title = 'Confirm action',
  message = 'Are you sure you want to continue?',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
}) {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (val) => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };

    const { overlay, close } = openModal({
      title,
      size: 'sm',
      bodyHtml: `<p style="color:var(--text-secondary);line-height:1.6;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn btn-outline modal-cancel-btn">${escapeHtml(cancelText)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} modal-confirm-btn">${escapeHtml(confirmText)}</button>
      `,
      onClose: () => finish(false),
    });

    overlay.querySelector('.modal-cancel-btn').addEventListener('click', () => {
      finish(false);
      close();
    });
    overlay.querySelector('.modal-confirm-btn').addEventListener('click', () => {
      finish(true);
      close();
    });
  });
}

/**
 * Shows a fullscreen image preview lightbox.
 */
export function openImageLightbox(url, caption = '') {
  openModal({
    title: caption || 'Image preview',
    size: 'lg',
    bodyHtml: `
      <div style="text-align:center;">
        <img src="${escapeHtml(url)}" alt="${escapeHtml(caption || 'Note image preview')}" class="lightbox-img" />
        ${caption ? `<p style="margin-top:0.75rem;color:var(--text-secondary);font-size:0.9rem;">${escapeHtml(caption)}</p>` : ''}
      </div>
    `,
  });
}
