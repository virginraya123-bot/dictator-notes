/**
 * Dictator Notes — Shared Sidebar & Header Layout
 * Renders consistent navigation, global search, notification bell,
 * profile dropdown, mobile menu, and handles outside-click closing.
 */

import { STORAGE_BUCKETS } from './supabase-config.js';
import { getSignedUrl } from './storage.js';
import { logoutUser } from './auth-guard.js';
import { initGlobalSearch } from './search.js';
import { startNotificationMonitor } from './notifications.js';
import { escapeHtml, getInitials } from './utils.js';
import { icon } from './icons.js';

const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', href: 'dashboard.html', iconName: 'dashboard' },
  { key: 'notes', label: 'My Notes', href: 'notes.html', iconName: 'notes' },
  { key: 'favorites', label: 'Favorites', href: 'favorites.html', iconName: 'star' },
  { key: 'attendance', label: 'Attendance', href: 'attendance.html', iconName: 'attendance' },
  { key: 'personal-attendance', label: 'Personal Attendance', href: 'personal-attendance.html', iconName: 'calendar' },
  { key: 'reminders', label: 'Reminders', href: 'reminders.html', iconName: 'bell' },
  { key: 'settings', label: 'Settings', href: 'settings.html', iconName: 'settings' },
];

/**
 * Injects the shared sidebar and top header into an authenticated page.
 */
export async function renderAppLayout({ activePage = 'dashboard', pageTitle = 'Dashboard', auth }) {
  const sidebarRoot = document.getElementById('sidebar-root');
  const headerRoot = document.getElementById('header-root');

  const displayName = auth?.profile?.full_name || auth?.user?.email?.split('@')[0] || 'User';
  const initials = getInitials(displayName, auth?.user?.email);

  if (sidebarRoot) {
    sidebarRoot.innerHTML = `
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <aside class="sidebar" id="app-sidebar" aria-label="Main navigation">
        <div class="sidebar-brand">
          <a href="dashboard.html" style="display:flex;align-items:center;gap:0.75rem;color:inherit;">
            <img src="assets/icons/logo.svg" alt="Dictator Notes logo" />
            <div class="sidebar-brand-text">
              <span class="sidebar-brand-name">Dictator Notes</span>
              <span class="sidebar-brand-tag">Notes &bull; Attendance &bull; Tasks</span>
            </div>
          </a>
          <button type="button" class="btn-icon btn-icon-sm sidebar-close-btn" id="sidebar-close-btn" aria-label="Close navigation menu">
            ${icon('x', 20)}
          </button>
        </div>

        <nav class="sidebar-nav">
          ${NAV_ITEMS.map(
            (item) => `
              <a href="${item.href}" class="nav-item ${activePage === item.key ? 'active' : ''}" ${activePage === item.key ? 'aria-current="page"' : ''}>
                ${icon(item.iconName, 20)}
                <span>${escapeHtml(item.label)}</span>
              </a>
            `
          ).join('')}
        </nav>

        <div class="sidebar-footer">
          <button type="button" class="nav-item nav-item-danger" id="sidebar-logout-btn">
            ${icon('logout', 20)}
            <span>Logout</span>
          </button>
        </div>
      </aside>
    `;
  }

  if (headerRoot) {
    headerRoot.innerHTML = `
      <header class="top-header">
        <div class="header-left">
          <button type="button" class="btn-icon menu-toggle" id="mobile-menu-btn" aria-label="Open navigation menu" aria-expanded="false">
            ${icon('menu', 22)}
          </button>
          <h1 class="header-page-title">${escapeHtml(pageTitle)}</h1>
        </div>

        <div class="header-search-wrap">
          <span class="header-search-icon">${icon('search', 18)}</span>
          <input
            type="search"
            id="global-search-input"
            class="header-search-input"
            placeholder="Search notes, tags, or reminders..."
            aria-label="Global search"
            autocomplete="off"
          />
          <div id="global-search-results" class="search-results-dropdown hidden" role="region" aria-label="Search results"></div>
        </div>

        <div class="header-right">
          <div class="header-dropdown-wrap">
            <button type="button" class="btn-icon notif-bell-btn" id="notif-bell-btn" aria-label="Notifications" aria-expanded="false">
              ${icon('bell', 21)}
              <span id="notif-badge" class="notif-badge hidden">0</span>
            </button>
            <div class="dropdown-menu dropdown-menu-wide hidden" id="notif-dropdown">
              <div class="dropdown-header">
                <strong>Due Reminders</strong>
                <a href="reminders.html" style="font-size:0.8rem;font-weight:600;">View all</a>
              </div>
              <div class="notif-list" id="notif-list">
                <div style="padding:1.25rem;text-align:center;color:var(--text-secondary);font-size:0.86rem;">
                  Checking reminders...
                </div>
              </div>
            </div>
          </div>

          <div class="header-dropdown-wrap">
            <button type="button" class="profile-trigger" id="profile-menu-btn" aria-label="Open profile menu" aria-expanded="false">
              <div class="avatar" id="header-avatar">${escapeHtml(initials)}</div>
              <span class="profile-name-label" id="header-user-name">${escapeHtml(displayName)}</span>
              <span style="color:var(--text-secondary);display:flex;">${icon('chevronDown', 15)}</span>
            </button>
            <div class="dropdown-menu hidden" id="profile-dropdown">
              <div style="padding:0.55rem 0.75rem 0.7rem;border-bottom:1px solid var(--border-light);margin-bottom:0.25rem;">
                <div style="font-weight:700;font-size:0.92rem;" id="dropdown-user-name">${escapeHtml(displayName)}</div>
                <div style="font-size:0.78rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;">${escapeHtml(auth?.user?.email || '')}</div>
              </div>
              <a href="settings.html#profile" class="dropdown-item">
                ${icon('user', 17)}
                <span>Profile settings</span>
              </a>
              <a href="settings.html#appearance" class="dropdown-item">
                ${icon('moon', 17)}
                <span>Theme settings</span>
              </a>
              <div class="dropdown-divider"></div>
              <button type="button" class="dropdown-item dropdown-item-danger" id="header-logout-btn">
                ${icon('logout', 17)}
                <span>Logout</span>
              </button>
            </div>
          </div>
        </div>
      </header>
    `;
  }

  // Wire mobile sidebar drawer
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const openMenuBtn = document.getElementById('mobile-menu-btn');
  const closeMenuBtn = document.getElementById('sidebar-close-btn');

  const setSidebarOpen = (open) => {
    if (!sidebar || !backdrop) return;
    sidebar.classList.toggle('open', open);
    backdrop.classList.toggle('open', open);
    if (openMenuBtn) openMenuBtn.setAttribute('aria-expanded', String(open));
  };

  if (openMenuBtn) openMenuBtn.addEventListener('click', () => setSidebarOpen(true));
  if (closeMenuBtn) closeMenuBtn.addEventListener('click', () => setSidebarOpen(false));
  if (backdrop) backdrop.addEventListener('click', () => setSidebarOpen(false));

  // Wire dropdowns (close on outside click & Escape)
  const notifBtn = document.getElementById('notif-bell-btn');
  const notifDropdown = document.getElementById('notif-dropdown');
  const profileBtn = document.getElementById('profile-menu-btn');
  const profileDropdown = document.getElementById('profile-dropdown');

  const closeAllDropdowns = () => {
    notifDropdown?.classList.add('hidden');
    profileDropdown?.classList.add('hidden');
    notifBtn?.setAttribute('aria-expanded', 'false');
    profileBtn?.setAttribute('aria-expanded', 'false');
  };

  notifBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = notifDropdown.classList.contains('hidden');
    closeAllDropdowns();
    if (isHidden) {
      notifDropdown.classList.remove('hidden');
      notifBtn.setAttribute('aria-expanded', 'true');
    }
  });

  profileBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = profileDropdown.classList.contains('hidden');
    closeAllDropdowns();
    if (isHidden) {
      profileDropdown.classList.remove('hidden');
      profileBtn.setAttribute('aria-expanded', 'true');
    }
  });

  document.addEventListener('click', (e) => {
    if (
      !notifDropdown?.contains(e.target) &&
      !notifBtn?.contains(e.target) &&
      !profileDropdown?.contains(e.target) &&
      !profileBtn?.contains(e.target)
    ) {
      closeAllDropdowns();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllDropdowns();
      setSidebarOpen(false);
    }
  });

  // Logout actions
  const handleLogout = () => logoutUser();
  document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('header-logout-btn')?.addEventListener('click', handleLogout);

  // Load private avatar signed URL if present
  if (auth?.profile?.avatar_path) {
    refreshHeaderAvatar(auth.profile.avatar_path, displayName, auth.user?.email);
  }

  // Initialize debounced global search and due reminder notifications
  if (auth?.user?.id) {
    initGlobalSearch(auth.user.id);
    startNotificationMonitor(auth);
  }
}

export async function refreshHeaderAvatar(avatarPath, fullName, email = '') {
  const avatarEl = document.getElementById('header-avatar');
  if (!avatarEl) return;
  if (!avatarPath) {
    avatarEl.textContent = getInitials(fullName, email);
    return;
  }
  const url = await getSignedUrl(STORAGE_BUCKETS.AVATARS, avatarPath);
  if (url) {
    avatarEl.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(fullName || 'User avatar')}" />`;
  } else {
    avatarEl.textContent = getInitials(fullName, email);
  }
}

export function refreshHeaderName(fullName) {
  const label = document.getElementById('header-user-name');
  const drop = document.getElementById('dropdown-user-name');
  if (label) label.textContent = fullName;
  if (drop) drop.textContent = fullName;
}
