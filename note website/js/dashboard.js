/**
 * Dictator Notes — Dashboard Page Controller
 * Loads real Supabase data for stats, recent notes, upcoming reminders,
 * attendance overview (with group selector), and optional sample data loader.
 */

import { supabase, STORAGE_BUCKETS } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import { getSignedUrlsBatch } from './storage.js';
import { loadSampleDataForUser } from './sample-data.js';
import {
  calculateAttendanceStats,
  escapeHtml,
  formatDate,
  formatErrorMessage,
  formatRelativeDate,
  formatTime,
  getTodayDateInputValue,
  setButtonLoading,
  showToast,
  stripMarkdown,
} from './utils.js';
import { icon } from './icons.js';

let authContext = null;
let allGroups = [];
let selectedGroupId = '';

async function initDashboard() {
  authContext = await requireAuth();
  if (!authContext) return;

  await renderAppLayout({ activePage: 'dashboard', pageTitle: 'Dashboard', auth: authContext });

  // Populate welcome header
  const firstName = (authContext.profile?.full_name || 'Student').trim().split(/\s+/)[0];
  const welcomeTitle = document.getElementById('welcome-heading');
  const welcomeDate = document.getElementById('welcome-date');
  if (welcomeTitle) welcomeTitle.textContent = `Welcome back, ${firstName}`;
  if (welcomeDate) {
    welcomeDate.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  }

  // Wire group selector for Attendance Overview
  const groupSelect = document.getElementById('dashboard-group-select');
  groupSelect?.addEventListener('change', (e) => {
    selectedGroupId = e.target.value;
    loadAttendanceOverview();
  });

  // Wire sample data button
  const sampleBtn = document.getElementById('load-sample-data-btn');
  sampleBtn?.addEventListener('click', async () => {
    setButtonLoading(sampleBtn, true, 'Loading...');
    try {
      const result = await loadSampleDataForUser(authContext.user.id);
      const totalAdded =
        result.createdNotes + result.createdParticipants + result.createdReminders;
      if (totalAdded === 0) {
        showToast('Sample data is already loaded in your workspace.', 'info');
      } else {
        showToast(
          `Added ${result.createdNotes} notes, ${result.createdParticipants} participants, and ${result.createdReminders} reminders.`,
          'success',
          { title: 'Sample data loaded' }
        );
      }
      await loadAllDashboardData();
    } catch (err) {
      showToast(formatErrorMessage(err, 'Could not load sample data.'), 'error');
    } finally {
      setButtonLoading(sampleBtn, false);
    }
  });

  await loadAllDashboardData();
}

async function loadAllDashboardData() {
  await Promise.all([
    loadStatsAndRecentNotes(),
    loadUpcomingReminders(),
    loadGroupsAndAttendance(),
  ]);
}

async function loadStatsAndRecentNotes() {
  const userId = authContext.user.id;
  const container = document.getElementById('recent-notes-container');

  try {
    const [totalRes, favRes, recentRes] = await Promise.all([
      supabase.from('notes').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      supabase
        .from('notes')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('is_favorite', true),
      supabase
        .from('notes')
        .select('id, title, content, category, is_favorite, is_pinned, updated_at')
        .eq('user_id', userId)
        .order('is_pinned', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(4),
    ]);

    if (totalRes.error) throw totalRes.error;
    if (favRes.error) throw favRes.error;
    if (recentRes.error) throw recentRes.error;

    const totalNotes = totalRes.count ?? 0;
    const favCount = favRes.count ?? 0;
    const recentNotes = recentRes.data || [];

    document.getElementById('stat-total-notes').textContent = String(totalNotes);
    document.getElementById('stat-fav-notes').textContent = String(favCount);

    // Show sample data helper strip if account is brand new
    const sampleStrip = document.getElementById('sample-data-strip');
    if (sampleStrip) {
      sampleStrip.classList.toggle('hidden', totalNotes > 0);
    }

    if (recentNotes.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <div class="empty-state-icon">${icon('notes', 28)}</div>
          <h3>No notes yet</h3>
          <p>Start organizing lectures, ideas, and study summaries by creating your first note.</p>
          <a href="note-editor.html" class="btn btn-primary btn-sm">${icon('plus', 16)} Create Note</a>
        </div>
      `;
      return;
    }

    // Fetch first image thumbnail for each recent note
    const noteIds = recentNotes.map((n) => n.id);
    const { data: images } = await supabase
      .from('note_images')
      .select('note_id, storage_path, created_at')
      .eq('user_id', userId)
      .in('note_id', noteIds)
      .order('created_at', { ascending: true });

    const firstImgByNote = new Map();
    for (const img of images || []) {
      if (!firstImgByNote.has(img.note_id)) {
        firstImgByNote.set(img.note_id, img.storage_path);
      }
    }

    const signedUrls = await getSignedUrlsBatch(
      STORAGE_BUCKETS.NOTE_IMAGES,
      Array.from(firstImgByNote.values())
    );

    container.innerHTML = recentNotes
      .map((note) => {
        const path = firstImgByNote.get(note.id);
        const imgUrl = path ? signedUrls.get(path) : null;
        const preview = stripMarkdown(note.content).slice(0, 120);

        return `
          <article class="note-card ${note.is_pinned ? 'is-pinned' : ''}">
            ${
              imgUrl
                ? `<a href="note-editor.html?id=${encodeURIComponent(note.id)}"><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(note.title)}" class="note-card-thumb" loading="lazy" /></a>`
                : ''
            }
            <div class="note-card-body">
              <div class="note-card-top">
                <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="note-card-title">${escapeHtml(note.title)}</a>
                <div class="note-card-badges">
                  ${note.is_pinned ? `<span class="pin-indicator" title="Pinned">${icon('pin', 15)}</span>` : ''}
                  ${note.is_favorite ? `<span style="color:#F59E0B;display:inline-flex;" title="Favorite">${icon('star', 15)}</span>` : ''}
                </div>
              </div>
              <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="note-card-preview" style="color:var(--text-secondary);">
                ${preview ? escapeHtml(preview) : 'No content preview yet.'}
              </a>
              <div class="note-card-footer">
                <span class="badge badge-primary">${escapeHtml(note.category)}</span>
                <span>${escapeHtml(formatRelativeDate(note.updated_at))}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  } catch (err) {
    container.innerHTML = `
      <div class="alert alert-error" style="grid-column:1 / -1;">
        ${icon('alertCircle', 19)}
        <div>Failed to load notes: ${escapeHtml(formatErrorMessage(err))}</div>
      </div>
    `;
  }
}

async function loadUpcomingReminders() {
  const userId = authContext.user.id;
  const container = document.getElementById('dashboard-reminders-container');

  try {
    const nowIso = new Date().toISOString();
    const [countRes, listRes] = await Promise.all([
      supabase
        .from('reminders')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('is_completed', false)
        .gte('due_at', nowIso),
      supabase
        .from('reminders')
        .select('id, title, due_at, priority, is_completed')
        .eq('user_id', userId)
        .eq('is_completed', false)
        .order('due_at', { ascending: true })
        .limit(5),
    ]);

    if (countRes.error) throw countRes.error;
    if (listRes.error) throw listRes.error;

    document.getElementById('stat-upcoming-reminders').textContent = String(countRes.count ?? 0);
    const reminders = listRes.data || [];

    if (reminders.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding:1.75rem 1rem;">
          <div class="empty-state-icon">${icon('bell', 24)}</div>
          <h3>No upcoming reminders</h3>
          <p>Stay on top of assignments and exams by adding a reminder.</p>
          <a href="reminders.html" class="btn btn-secondary btn-sm">${icon('plus', 15)} Add Reminder</a>
        </div>
      `;
      return;
    }

    container.innerHTML = reminders
      .map((rem) => {
        const badgeClass =
          rem.priority === 'high' ? 'badge-danger'
          : rem.priority === 'medium' ? 'badge-warning'
          : 'badge-info';
        const isOverdue = new Date(rem.due_at).getTime() < Date.now();

        return `
          <div class="mini-reminder-item">
            <input
              type="checkbox"
              class="mini-reminder-check"
              data-id="${escapeHtml(rem.id)}"
              aria-label="Mark ${escapeHtml(rem.title)} as completed"
            />
            <div class="mini-reminder-body">
              <div class="mini-reminder-title">${escapeHtml(rem.title)}</div>
              <div class="mini-reminder-meta">
                <span>${icon('calendar', 13)} ${escapeHtml(formatDate(rem.due_at))}</span>
                <span>${icon('clock', 13)} ${escapeHtml(formatTime(rem.due_at))}</span>
                <span class="badge ${badgeClass}" style="padding:0.08rem 0.48rem;font-size:0.7rem;">${escapeHtml(rem.priority)}</span>
                ${isOverdue ? '<span class="badge badge-danger" style="padding:0.08rem 0.48rem;font-size:0.7rem;">Overdue</span>' : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('.mini-reminder-check').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const id = chk.dataset.id;
        chk.disabled = true;
        try {
          const { error } = await supabase
            .from('reminders')
            .update({ is_completed: true })
            .eq('id', id)
            .eq('user_id', userId);
          if (error) throw error;
          showToast('Reminder marked completed!', 'success');
          await loadUpcomingReminders();
        } catch (err) {
          chk.checked = false;
          chk.disabled = false;
          showToast(formatErrorMessage(err), 'error');
        }
      });
    });
  } catch (err) {
    container.innerHTML = `
      <div class="alert alert-error">${icon('alertCircle', 19)}<div>${escapeHtml(formatErrorMessage(err))}</div></div>
    `;
  }
}

async function loadGroupsAndAttendance() {
  const userId = authContext.user.id;
  const select = document.getElementById('dashboard-group-select');

  try {
    const { data: groups, error } = await supabase
      .from('attendance_groups')
      .select('id, name')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    allGroups = groups || [];

    if (allGroups.length === 0) {
      if (select) select.classList.add('hidden');
      selectedGroupId = '';
      document.getElementById('stat-today-attendance').textContent = '—';
      renderAttendanceEmptyState('No attendance groups created yet.');
      return;
    }

    if (!selectedGroupId || !allGroups.some((g) => g.id === selectedGroupId)) {
      selectedGroupId = allGroups[0].id;
    }

    if (select) {
      select.classList.remove('hidden');
      select.innerHTML = allGroups
        .map(
          (g) => `<option value="${escapeHtml(g.id)}" ${g.id === selectedGroupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
        )
        .join('');
    }

    await loadAttendanceOverview();
  } catch (err) {
    renderAttendanceEmptyState(formatErrorMessage(err));
  }
}

async function loadAttendanceOverview() {
  const userId = authContext.user.id;
  const today = getTodayDateInputValue();
  const statEl = document.getElementById('stat-today-attendance');
  const overviewEl = document.getElementById('attendance-overview-body');

  if (!selectedGroupId) {
    statEl.textContent = '—';
    renderAttendanceEmptyState('Select or create a group to view attendance.');
    return;
  }

  try {
    const { data: records, error } = await supabase
      .from('attendance_records')
      .select('status')
      .eq('user_id', userId)
      .eq('group_id', selectedGroupId)
      .eq('attendance_date', today);

    if (error) throw error;

    const stats = calculateAttendanceStats(records || []);
    if (stats.totalMarked === 0) {
      statEl.textContent = '0%';
      const labelEl = document.getElementById('stat-today-attendance-label');
      if (labelEl) labelEl.textContent = "Today's Attendance (Not marked)";
      renderAttendanceEmptyState(`No attendance recorded today (${formatDate(today)}) for this group.`);
      return;
    }

    const labelEl = document.getElementById('stat-today-attendance-label');
    if (labelEl) labelEl.textContent = `Today's Attendance (${stats.present + stats.late}/${stats.totalMarked})`;
    statEl.textContent = `${stats.percentage}%`;

    const pct = (count) => (stats.totalMarked > 0 ? Math.round((count / stats.totalMarked) * 100) : 0);

    overviewEl.innerHTML = `
      <div class="attendance-overview-grid">
        <div>
          <div class="attendance-pct-circle" style="--pct:${stats.percentage};">
            <div class="attendance-pct-inner">
              <strong>${stats.percentage}%</strong>
              <span>Attendance</span>
            </div>
          </div>
          <p style="text-align:center;font-size:0.78rem;color:var(--text-secondary);margin-top:0.65rem;">
            ${escapeHtml(formatDate(today))} · ${stats.totalMarked} marked
          </p>
        </div>
        <div class="attendance-bars">
          <div class="overview-bar-row">
            <span class="overview-bar-label">Present</span>
            <div class="progress-track"><div class="progress-fill present" style="width:${pct(stats.present)}%"></div></div>
            <span class="overview-bar-count">${stats.present}</span>
          </div>
          <div class="overview-bar-row">
            <span class="overview-bar-label">Absent</span>
            <div class="progress-track"><div class="progress-fill absent" style="width:${pct(stats.absent)}%"></div></div>
            <span class="overview-bar-count">${stats.absent}</span>
          </div>
          <div class="overview-bar-row">
            <span class="overview-bar-label">Late</span>
            <div class="progress-track"><div class="progress-fill late" style="width:${pct(stats.late)}%"></div></div>
            <span class="overview-bar-count">${stats.late}</span>
          </div>
          <div class="overview-bar-row">
            <span class="overview-bar-label">Excused</span>
            <div class="progress-track"><div class="progress-fill excused" style="width:${pct(stats.excused)}%"></div></div>
            <span class="overview-bar-count">${stats.excused}</span>
          </div>
          <p style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.25rem;">
            Formula: ((Present + Late) / Total Marked) × 100
          </p>
        </div>
      </div>
    `;
  } catch (err) {
    renderAttendanceEmptyState(formatErrorMessage(err));
  }
}

function renderAttendanceEmptyState(message) {
  const overviewEl = document.getElementById('attendance-overview-body');
  if (!overviewEl) return;
  overviewEl.innerHTML = `
    <div class="empty-state" style="padding:1.5rem 1rem;">
      <div class="empty-state-icon">${icon('attendance', 26)}</div>
      <h3>No attendance data for today</h3>
      <p>${escapeHtml(message)}</p>
      <a href="attendance.html" class="btn btn-primary btn-sm">${icon('check', 16)} Take Attendance</a>
    </div>
  `;
}

initDashboard();
