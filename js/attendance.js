/**
 * Dictator Notes — Attendance Management Controller
 * Tabs: Take Attendance, Groups & Participants, History & Reports (with safe CSV Export).
 */

import { supabase } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import {
  calculateAttendanceStats,
  confirmDialog,
  csvEscapeSafe,
  debounce,
  escapeHtml,
  formatDate,
  formatErrorMessage,
  getTodayDateInputValue,
  openModal,
  setButtonLoading,
  showToast,
} from './utils.js';
import { icon } from './icons.js';

let auth = null;
let groups = [];
let selectedTakeGroupId = '';
let selectedManageGroupId = '';
let currentParticipants = []; // for Take Attendance
let attendanceDraft = new Map(); // participantId -> { status, comment }
let savedAttendanceMap = new Map(); // participantId -> { status, comment } for currently loaded date
let groupAllRecords = []; // all saved attendance records for selectedTakeGroupId
let groupStatsByParticipant = new Map(); // participantId -> stats object
let managedParticipants = []; // for Groups & Participants tab
let managedStatsByParticipant = new Map(); // participantId -> stats object
let managedParticipantSearch = '';

async function initAttendance() {
  auth = await requireAuth();
  if (!auth) return;

  await renderAppLayout({ activePage: 'attendance', pageTitle: 'Attendance', auth });

  wireTabs();
  wireTakeAttendanceControls();
  wireHistoryControls();

  const dateInput = document.getElementById('take-date');
  if (dateInput) dateInput.value = getTodayDateInputValue();

  // Default history date range to last 30 days through today
  const histFrom = document.getElementById('hist-from-date');
  const histTo = document.getElementById('hist-to-date');
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  if (histFrom) {
    histFrom.value = `${thirtyDaysAgo.getFullYear()}-${String(thirtyDaysAgo.getMonth() + 1).padStart(2, '0')}-${String(thirtyDaysAgo.getDate()).padStart(2, '0')}`;
  }
  if (histTo) histTo.value = getTodayDateInputValue();

  await refreshGroups();
}

function wireTabs() {
  const buttons = document.querySelectorAll('.tab-btn[data-tab]');
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      buttons.forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('hidden', panel.id !== `tab-${target}`);
      });

      if (target === 'groups') renderGroupsPanel();
      if (target === 'history') loadHistoryAndReports();
    });
  });
}

async function refreshGroups() {
  const { data, error } = await supabase
    .from('attendance_groups')
    .select('id, name, description, created_at')
    .eq('user_id', auth.user.id)
    .order('created_at', { ascending: false });

  if (error) {
    showToast(formatErrorMessage(error, 'Failed to load groups.'), 'error');
    return;
  }

  groups = data || [];
  if (!selectedTakeGroupId || !groups.some((g) => g.id === selectedTakeGroupId)) {
    selectedTakeGroupId = groups[0]?.id || '';
  }
  if (!selectedManageGroupId || !groups.some((g) => g.id === selectedManageGroupId)) {
    selectedManageGroupId = groups[0]?.id || '';
  }

  populateGroupSelects();
  renderGroupsPanel();

  if (selectedTakeGroupId) {
    await loadTakeAttendanceTable();
  } else {
    renderTakeEmptyState('No attendance groups yet. Create your first group to start taking attendance.');
  }
}

function populateGroupSelects() {
  const takeSelect = document.getElementById('take-group-select');
  const histSelect = document.getElementById('hist-group-filter');

  const optionsHtml =
    groups.length > 0
      ? groups
          .map(
            (g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`
          )
          .join('')
      : '<option value="">No groups available</option>';

  if (takeSelect) {
    takeSelect.innerHTML = optionsHtml;
    if (selectedTakeGroupId) takeSelect.value = selectedTakeGroupId;
  }
  if (histSelect) {
    const prev = histSelect.value;
    histSelect.innerHTML = `<option value="all">All Groups</option>${groups
      .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`)
      .join('')}`;
    if (prev && (prev === 'all' || groups.some((g) => g.id === prev))) {
      histSelect.value = prev;
    }
  }
}

/* ============================================================================
   TAB 1: TAKE ATTENDANCE
   ============================================================================ */
function wireTakeAttendanceControls() {
  document.getElementById('take-group-select')?.addEventListener('change', (e) => {
    selectedTakeGroupId = e.target.value;
    loadTakeAttendanceTable();
  });

  document.getElementById('take-date')?.addEventListener('change', () => {
    if (document.getElementById('take-group-select')?.value) {
      loadTakeAttendanceTable();
    }
  });

  document.getElementById('load-attendance-btn')?.addEventListener('click', loadTakeAttendanceTable);
  document.getElementById('mark-all-present-btn')?.addEventListener('click', () => markAll('present'));
  document.getElementById('mark-all-absent-btn')?.addEventListener('click', () => markAll('absent'));
  document.getElementById('save-attendance-btn')?.addEventListener('click', saveAttendance);
  document.getElementById('new-group-quick-btn')?.addEventListener('click', () => openGroupModal());
}

function getStatusBadgeClass(status) {
  if (status === 'present') return 'badge-success';
  if (status === 'absent') return 'badge-danger';
  if (status === 'late') return 'badge-warning';
  return 'badge-info';
}

function getPctColorClass(pct) {
  if (pct === null || pct === undefined) return '';
  if (pct >= 75) return 'pct-good';
  if (pct >= 50) return 'pct-mid';
  return 'pct-low';
}

function getPctFillClass(pct) {
  if (pct === null || pct === undefined) return 'primary';
  if (pct >= 75) return 'present';
  if (pct >= 50) return 'late';
  return 'absent';
}

function formatStatusLabel(status) {
  if (!status) return 'Not Marked';
  return status[0].toUpperCase() + status.slice(1);
}

function renderInlinePctCell(stats) {
  if (!stats || stats.totalMarked === 0) {
    return `
      <div class="pct-cell">
        <div class="pct-cell-head">
          <strong>—</strong>
          <span class="pct-cell-ratio">0 marked</span>
        </div>
        <div class="progress-track pct-bar-sm"><div class="progress-fill" style="width:0%"></div></div>
      </div>
    `;
  }
  const attended = stats.present + stats.late;
  return `
    <div class="pct-cell">
      <div class="pct-cell-head">
        <strong class="${getPctColorClass(stats.percentage)}">${stats.percentage}%</strong>
        <span class="pct-cell-ratio">${attended}/${stats.totalMarked}</span>
      </div>
      <div class="progress-track pct-bar-sm"><div class="progress-fill ${getPctFillClass(stats.percentage)}" style="width:${stats.percentage}%"></div></div>
    </div>
  `;
}

function renderMarkedStatusCell(participantId) {
  const saved = savedAttendanceMap.get(participantId);
  const draft = attendanceDraft.get(participantId);
  if (saved) {
    const isDirty =
      draft && (draft.status !== saved.status || (draft.comment || '').trim() !== (saved.comment || '').trim());
    return `
      <div class="marked-status-wrap">
        <span class="badge ${getStatusBadgeClass(saved.status)}">${escapeHtml(formatStatusLabel(saved.status))}</span>
        <span class="marked-sub-label ${isDirty ? 'is-unsaved' : ''}">${isDirty ? 'Unsaved edit' : 'Saved'}</span>
      </div>
    `;
  }
  return `
    <div class="marked-status-wrap">
      <span class="badge badge-neutral">Not Saved</span>
      <span class="marked-sub-label is-unsaved">${draft ? `Pending: ${escapeHtml(formatStatusLabel(draft.status))}` : 'Click Save'}</span>
    </div>
  `;
}

function buildStatsByParticipant(records) {
  const mapById = new Map();
  for (const r of records || []) {
    if (!mapById.has(r.participant_id)) mapById.set(r.participant_id, []);
    mapById.get(r.participant_id).push(r);
  }
  const result = new Map();
  for (const [pid, list] of mapById.entries()) {
    result.set(pid, calculateAttendanceStats(list));
  }
  return result;
}

function renderTakeEmptyState(message) {
  const tbody = document.getElementById('take-attendance-area');
  const summary = document.getElementById('take-summary-strip');
  const actionsRow = document.getElementById('take-quick-actions');
  const overviewCard = document.getElementById('group-marked-overview-card');
  if (summary) summary.classList.add('hidden');
  if (actionsRow) actionsRow.classList.add('hidden');
  if (overviewCard) overviewCard.classList.add('hidden');
  tbody.innerHTML = `
    <div class="empty-state">
      <div class="empty-state-icon">${icon('users', 28)}</div>
      <h3>Ready to track attendance?</h3>
      <p>${escapeHtml(message)}</p>
      <button type="button" class="btn btn-primary btn-sm" id="empty-create-group-btn">${icon('plus', 16)} Create Group</button>
    </div>
  `;
  document.getElementById('empty-create-group-btn')?.addEventListener('click', () => openGroupModal());
}

async function loadTakeAttendanceTable() {
  const groupId = document.getElementById('take-group-select')?.value;
  const dateVal = document.getElementById('take-date')?.value;
  const area = document.getElementById('take-attendance-area');

  if (!groupId) {
    renderTakeEmptyState('Select or create an attendance group first.');
    return;
  }
  if (!dateVal) {
    showToast('Please select a date before loading attendance.', 'warning');
    return;
  }

  selectedTakeGroupId = groupId;
  area.innerHTML = `<div style="display:flex;justify-content:center;padding:2.5rem;"><span class="spinner"></span></div>`;

  try {
    const [partsRes, allRecsRes] = await Promise.all([
      supabase
        .from('participants')
        .select('id, full_name, roll_number')
        .eq('user_id', auth.user.id)
        .eq('group_id', groupId)
        .order('roll_number', { ascending: true, nullsFirst: false })
        .order('full_name', { ascending: true }),
      supabase
        .from('attendance_records')
        .select('id, participant_id, attendance_date, status, comment')
        .eq('user_id', auth.user.id)
        .eq('group_id', groupId)
        .order('attendance_date', { ascending: false })
        .limit(1000),
    ]);

    if (partsRes.error) throw partsRes.error;
    if (allRecsRes.error) throw allRecsRes.error;

    currentParticipants = partsRes.data || [];
    groupAllRecords = allRecsRes.data || [];
    groupStatsByParticipant = buildStatsByParticipant(groupAllRecords);
    attendanceDraft = new Map();
    savedAttendanceMap = new Map();

    for (const r of groupAllRecords) {
      if (r.attendance_date === dateVal) {
        savedAttendanceMap.set(r.participant_id, r);
      }
    }

    for (const p of currentParticipants) {
      const existing = savedAttendanceMap.get(p.id);
      attendanceDraft.set(p.id, {
        status: existing?.status || 'present',
        comment: existing?.comment || '',
      });
    }

    if (currentParticipants.length === 0) {
      document.getElementById('take-summary-strip')?.classList.add('hidden');
      document.getElementById('take-quick-actions')?.classList.add('hidden');
      document.getElementById('group-marked-overview-card')?.classList.add('hidden');
      area.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users', 26)}</div>
          <h3>No participants in this group</h3>
          <p>Add students or team members to this group before marking attendance.</p>
          <button type="button" class="btn btn-primary btn-sm" id="goto-add-participants-btn">${icon('plus', 16)} Manage Participants</button>
        </div>
      `;
      document.getElementById('goto-add-participants-btn')?.addEventListener('click', () => {
        selectedManageGroupId = groupId;
        document.querySelector('.tab-btn[data-tab="groups"]')?.click();
      });
      return;
    }

    const existingNotice = savedAttendanceMap.size > 0
      ? `<div class="alert alert-info" style="margin-bottom:1rem;">${icon('calendar', 18)}<div>Showing saved attendance for <strong>${escapeHtml(formatDate(dateVal))}</strong> (${savedAttendanceMap.size}/${currentParticipants.length} marked). Edit any status below and click <strong>Save Attendance</strong> to update.</div></div>`
      : `<div class="alert alert-warning" style="margin-bottom:1rem;">${icon('alertCircle', 18)}<div>Attendance for <strong>${escapeHtml(formatDate(dateVal))}</strong> has not been saved yet. Choose statuses below and click <strong>Save Attendance</strong>.</div></div>`;

    document.getElementById('take-summary-strip')?.classList.remove('hidden');
    document.getElementById('take-quick-actions')?.classList.remove('hidden');

    area.innerHTML = `
      ${existingNotice}
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:80px;">Roll No</th>
              <th>Name</th>
              <th>Status</th>
              <th>Marked (${escapeHtml(formatDate(dateVal))})</th>
              <th>Overall %</th>
              <th>Comment</th>
            </tr>
          </thead>
          <tbody>
            ${currentParticipants
              .map((p) => {
                const entry = attendanceDraft.get(p.id);
                const stats = groupStatsByParticipant.get(p.id);
                return `
                  <tr data-pid="${escapeHtml(p.id)}">
                    <td><strong>${escapeHtml(p.roll_number || '—')}</strong></td>
                    <td>${escapeHtml(p.full_name)}</td>
                    <td>
                      <div class="status-btn-group" role="group" aria-label="Attendance status for ${escapeHtml(p.full_name)}">
                        ${['present', 'absent', 'late', 'excused']
                          .map(
                            (st) => `
                              <button
                                type="button"
                                class="status-pill-btn is-${st} ${entry.status === st ? 'active' : ''}"
                                data-pid="${escapeHtml(p.id)}"
                                data-status="${st}"
                                aria-pressed="${entry.status === st}"
                              >${st[0].toUpperCase() + st.slice(1)}</button>
                            `
                          )
                          .join('')}
                      </div>
                    </td>
                    <td data-marked-cell="${escapeHtml(p.id)}">${renderMarkedStatusCell(p.id)}</td>
                    <td>${renderInlinePctCell(stats)}</td>
                    <td>
                      <input
                        type="text"
                        class="form-control comment-input"
                        data-comment-pid="${escapeHtml(p.id)}"
                        value="${escapeHtml(entry.comment)}"
                        placeholder="Optional note..."
                        maxlength="300"
                        aria-label="Comment for ${escapeHtml(p.full_name)}"
                      />
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    // Wire individual status buttons
    area.querySelectorAll('.status-pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.pid;
        const st = btn.dataset.status;
        const entry = attendanceDraft.get(pid);
        if (!entry) return;
        entry.status = st;

        const row = btn.closest('tr');
        row.querySelectorAll('.status-pill-btn').forEach((b) => {
          const isActive = b.dataset.status === st;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', String(isActive));
        });
        const markedCell = row.querySelector(`[data-marked-cell="${pid}"]`);
        if (markedCell) markedCell.innerHTML = renderMarkedStatusCell(pid);
        updateTakeSummary();
      });
    });

    // Wire comments
    area.querySelectorAll('[data-comment-pid]').forEach((input) => {
      input.addEventListener('input', () => {
        const pid = input.dataset.commentPid;
        const entry = attendanceDraft.get(pid);
        if (entry) entry.comment = input.value;
        const markedCell = area.querySelector(`[data-marked-cell="${pid}"]`);
        if (markedCell) markedCell.innerHTML = renderMarkedStatusCell(pid);
      });
    });

    updateTakeSummary();
    renderGroupMarkedOverview();
  } catch (err) {
    area.innerHTML = `<div class="alert alert-error">${icon('alertCircle', 19)}<div>${escapeHtml(formatErrorMessage(err))}</div></div>`;
  }
}

function renderGroupMarkedOverview() {
  const card = document.getElementById('group-marked-overview-card');
  const sub = document.getElementById('group-marked-overview-sub');
  const overallBadge = document.getElementById('group-overall-pct-badge');
  const pctArea = document.getElementById('take-participant-pct-area');
  const recentArea = document.getElementById('take-recent-marked-area');
  if (!card || !pctArea || !recentArea) return;

  card.classList.remove('hidden');
  const grpName = groups.find((g) => g.id === selectedTakeGroupId)?.name || 'Selected Group';
  const overall = calculateAttendanceStats(groupAllRecords);
  const uniqueDates = new Set(groupAllRecords.map((r) => r.attendance_date));

  if (sub) {
    sub.textContent = `${grpName} · ${groupAllRecords.length} saved record(s) across ${uniqueDates.size} date(s)`;
  }
  if (overallBadge) {
    overallBadge.textContent =
      overall.percentage !== null ? `Overall: ${overall.percentage}%` : 'Overall: —';
  }

  // Participant Attendance % Table
  pctArea.innerHTML = `
    <div class="table-wrap">
      <table class="data-table" style="min-width:380px;">
        <thead>
          <tr>
            <th>Roll</th>
            <th>Participant</th>
            <th>P / L / A / E</th>
            <th>Attendance %</th>
          </tr>
        </thead>
        <tbody>
          ${currentParticipants
            .map((p) => {
              const st = groupStatsByParticipant.get(p.id) || {
                present: 0,
                late: 0,
                absent: 0,
                excused: 0,
                totalMarked: 0,
                percentage: null,
              };
              return `
                <tr>
                  <td><strong>${escapeHtml(p.roll_number || '—')}</strong></td>
                  <td>${escapeHtml(p.full_name)}</td>
                  <td>
                    <span class="pct-badge-group">
                      <span class="count-pill" style="color:var(--success-dark);background:var(--success-bg);" title="Present">P:${st.present}</span>
                      <span class="count-pill" style="color:var(--warning-dark);background:var(--warning-bg);" title="Late">L:${st.late}</span>
                      <span class="count-pill" style="color:var(--danger-dark);background:var(--danger-bg);" title="Absent">A:${st.absent}</span>
                      <span class="count-pill" style="color:var(--info-dark);background:var(--info-bg);" title="Excused">E:${st.excused}</span>
                    </span>
                  </td>
                  <td>${renderInlinePctCell(st)}</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  // Latest Saved Marked Records
  if (groupAllRecords.length === 0) {
    recentArea.innerHTML = `
      <div class="empty-state" style="padding:1.5rem 1rem;">
        <p>No saved attendance records yet for this group. Click <strong>Save Attendance</strong> above to record your first day.</p>
      </div>
    `;
    return;
  }

  const pMap = new Map(currentParticipants.map((p) => [p.id, p]));
  const latestRows = groupAllRecords.slice(0, 15);

  recentArea.innerHTML = `
    <div class="table-wrap">
      <table class="data-table" style="min-width:340px;">
        <thead>
          <tr>
            <th>Date</th>
            <th>Participant</th>
            <th>Marked</th>
          </tr>
        </thead>
        <tbody>
          ${latestRows
            .map((r) => {
              const p = pMap.get(r.participant_id);
              const label = p ? `${p.roll_number ? p.roll_number + ' - ' : ''}${p.full_name}` : 'Participant';
              return `
                <tr>
                  <td>${escapeHtml(formatDate(r.attendance_date))}</td>
                  <td>${escapeHtml(label)}</td>
                  <td><span class="badge ${getStatusBadgeClass(r.status)}">${escapeHtml(formatStatusLabel(r.status))}</span></td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
    ${
      groupAllRecords.length > 15
        ? `<p style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.5rem;">Showing latest 15 of ${groupAllRecords.length} records. Open <strong>History &amp; Reports</strong> for all records and CSV export.</p>`
        : ''
    }
  `;
}

function markAll(status) {
  for (const p of currentParticipants) {
    const entry = attendanceDraft.get(p.id);
    if (entry) entry.status = status;
  }
  document.querySelectorAll('#take-attendance-area .status-pill-btn').forEach((btn) => {
    const isActive = btn.dataset.status === status;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
  for (const p of currentParticipants) {
    const markedCell = document.querySelector(`[data-marked-cell="${p.id}"]`);
    if (markedCell) markedCell.innerHTML = renderMarkedStatusCell(p.id);
  }
  updateTakeSummary();
}

function updateTakeSummary() {
  const entries = Array.from(attendanceDraft.values());
  const stats = calculateAttendanceStats(entries);

  document.getElementById('sum-total').textContent = String(currentParticipants.length);
  document.getElementById('sum-present').textContent = String(stats.present);
  document.getElementById('sum-absent').textContent = String(stats.absent);
  document.getElementById('sum-late').textContent = String(stats.late);
  document.getElementById('sum-excused').textContent = String(stats.excused);
  document.getElementById('sum-pct').textContent =
    stats.percentage !== null ? `${stats.percentage}%` : '—';
}

async function saveAttendance() {
  const saveBtn = document.getElementById('save-attendance-btn');
  const groupId = document.getElementById('take-group-select')?.value;
  const dateVal = document.getElementById('take-date')?.value;

  if (!groupId || !dateVal) {
    showToast('Please select both a group and a date.', 'warning');
    return;
  }
  if (currentParticipants.length === 0) {
    showToast('No participants to save attendance for.', 'warning');
    return;
  }

  const rows = currentParticipants.map((p) => {
    const entry = attendanceDraft.get(p.id) || { status: 'present', comment: '' };
    return {
      user_id: auth.user.id,
      group_id: groupId,
      participant_id: p.id,
      attendance_date: dateVal,
      status: entry.status,
      comment: (entry.comment || '').trim(),
    };
  });

  setButtonLoading(saveBtn, true, 'Saving...');
  try {
    const { error } = await supabase
      .from('attendance_records')
      .upsert(rows, { onConflict: 'participant_id,attendance_date' });
    if (error) throw error;

    showToast('Attendance saved successfully.', 'success');
    await loadTakeAttendanceTable();
  } catch (err) {
    showToast(formatErrorMessage(err, 'Unable to save attendance.'), 'error');
  } finally {
    setButtonLoading(saveBtn, false);
  }
}

/* ============================================================================
   TAB 2: GROUPS & PARTICIPANTS
   ============================================================================ */
document.getElementById('add-group-btn')?.addEventListener('click', () => openGroupModal());
document.getElementById('add-participant-btn')?.addEventListener('click', () => {
  if (!selectedManageGroupId) {
    showToast('Select or create a group first.', 'warning');
    return;
  }
  openParticipantModal();
});
document.getElementById('participant-search')?.addEventListener(
  'input',
  debounce((e) => {
    managedParticipantSearch = e.target.value.trim().toLowerCase();
    renderManagedParticipantsTable();
  }, 200)
);

function renderGroupsPanel() {
  const listEl = document.getElementById('groups-list');
  if (!listEl) return;

  if (groups.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="padding:1.5rem;">
        <div class="empty-state-icon">${icon('users', 24)}</div>
        <h3>No groups yet</h3>
        <p>Create a class or team group like "Computer Science" or "Class A".</p>
      </div>
    `;
    document.getElementById('selected-group-title').textContent = 'Select a Group';
    document.getElementById('participants-table-area').innerHTML =
      '<p style="color:var(--text-secondary);font-size:0.9rem;">Create a group to manage its participants.</p>';
    return;
  }

  listEl.innerHTML = groups
    .map(
      (g) => `
        <div class="group-card ${g.id === selectedManageGroupId ? 'active' : ''}" data-gid="${escapeHtml(g.id)}">
          <div class="group-card-head">
            <div>
              <h4>${escapeHtml(g.name)}</h4>
              ${g.description ? `<p>${escapeHtml(g.description)}</p>` : ''}
            </div>
            <div class="group-card-actions">
              <button type="button" class="btn-icon btn-icon-sm" data-edit-group="${escapeHtml(g.id)}" aria-label="Edit group">${icon('edit', 15)}</button>
              <button type="button" class="btn-icon btn-icon-sm" data-del-group="${escapeHtml(g.id)}" aria-label="Delete group" style="color:var(--danger);">${icon('trash', 15)}</button>
            </div>
          </div>
          <div class="group-card-meta">
            <span>Created ${escapeHtml(formatDate(g.created_at))}</span>
            <span style="color:var(--primary);font-weight:600;">Open &rarr;</span>
          </div>
        </div>
      `
    )
    .join('');

  listEl.querySelectorAll('.group-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectedManageGroupId = card.dataset.gid;
      renderGroupsPanel();
    });
  });

  listEl.querySelectorAll('[data-edit-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const grp = groups.find((g) => g.id === btn.dataset.editGroup);
      if (grp) openGroupModal(grp);
    });
  });

  listEl.querySelectorAll('[data-del-group]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const grp = groups.find((g) => g.id === btn.dataset.delGroup);
      if (!grp) return;
      const confirmed = await confirmDialog({
        title: 'Delete group?',
        message: `Deleting "${grp.name}" will permanently delete all participants and attendance records inside it.`,
        confirmText: 'Delete Group',
        danger: true,
      });
      if (!confirmed) return;

      try {
        const { error } = await supabase
          .from('attendance_groups')
          .delete()
          .eq('id', grp.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Group deleted.', 'success');
        await refreshGroups();
      } catch (err) {
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });

  loadManagedParticipants();
}

async function loadManagedParticipants() {
  const grp = groups.find((g) => g.id === selectedManageGroupId);
  const titleEl = document.getElementById('selected-group-title');
  const area = document.getElementById('participants-table-area');
  if (!grp) return;

  if (titleEl) titleEl.textContent = grp.name;
  area.innerHTML = `<div style="display:flex;justify-content:center;padding:2rem;"><span class="spinner"></span></div>`;

  const [partsRes, recsRes] = await Promise.all([
    supabase
      .from('participants')
      .select('id, full_name, roll_number, created_at')
      .eq('user_id', auth.user.id)
      .eq('group_id', grp.id)
      .order('roll_number', { ascending: true, nullsFirst: false })
      .order('full_name', { ascending: true }),
    supabase
      .from('attendance_records')
      .select('participant_id, status')
      .eq('user_id', auth.user.id)
      .eq('group_id', grp.id)
      .limit(1000),
  ]);

  if (partsRes.error) {
    area.innerHTML = `<div class="alert alert-error">${icon('alertCircle', 19)}<div>${escapeHtml(formatErrorMessage(partsRes.error))}</div></div>`;
    return;
  }

  managedParticipants = partsRes.data || [];
  managedStatsByParticipant = buildStatsByParticipant(recsRes.data || []);
  renderManagedParticipantsTable();
}

function renderManagedParticipantsTable() {
  const area = document.getElementById('participants-table-area');
  const filtered = managedParticipants.filter((p) => {
    if (!managedParticipantSearch) return true;
    return (
      p.full_name.toLowerCase().includes(managedParticipantSearch) ||
      (p.roll_number || '').toLowerCase().includes(managedParticipantSearch)
    );
  });

  if (filtered.length === 0) {
    area.innerHTML = `
      <div class="empty-state" style="padding:1.75rem 1rem;">
        <div class="empty-state-icon">${icon('user', 24)}</div>
        <h3>${managedParticipantSearch ? 'No matching participants' : 'No participants yet'}</h3>
        <p>${managedParticipantSearch ? 'Try another name or roll number.' : 'Click "Add Participant" to add people to this group.'}</p>
      </div>
    `;
    return;
  }

  area.innerHTML = `
    <div class="table-wrap">
      <table class="data-table" style="min-width:440px;">
        <thead>
          <tr>
            <th style="width:90px;">Roll No</th>
            <th>Full Name</th>
            <th>Marked</th>
            <th>Attendance %</th>
            <th style="width:110px;text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const st = managedStatsByParticipant.get(p.id);
              const markedCount = st ? st.totalMarked : 0;
              return `
                <tr>
                  <td><strong>${escapeHtml(p.roll_number || '—')}</strong></td>
                  <td>${escapeHtml(p.full_name)}</td>
                  <td>${markedCount}</td>
                  <td>${renderInlinePctCell(st)}</td>
                  <td style="text-align:right;">
                    <button type="button" class="btn-icon btn-icon-sm" data-edit-part="${escapeHtml(p.id)}" aria-label="Edit participant">${icon('edit', 15)}</button>
                    <button type="button" class="btn-icon btn-icon-sm" data-del-part="${escapeHtml(p.id)}" aria-label="Remove participant" style="color:var(--danger);">${icon('trash', 15)}</button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  area.querySelectorAll('[data-edit-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const part = managedParticipants.find((p) => p.id === btn.dataset.editPart);
      if (part) openParticipantModal(part);
    });
  });

  area.querySelectorAll('[data-del-part]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const part = managedParticipants.find((p) => p.id === btn.dataset.delPart);
      if (!part) return;
      const confirmed = await confirmDialog({
        title: 'Remove participant?',
        message: `Remove "${part.full_name}" from this group? Their attendance history in this group will also be deleted.`,
        confirmText: 'Remove',
        danger: true,
      });
      if (!confirmed) return;

      try {
        const { error } = await supabase
          .from('participants')
          .delete()
          .eq('id', part.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Participant removed.', 'success');
        await loadManagedParticipants();
        if (selectedTakeGroupId === selectedManageGroupId) await loadTakeAttendanceTable();
      } catch (err) {
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });
}

function openGroupModal(existing = null) {
  const { overlay, close } = openModal({
    title: existing ? 'Edit Attendance Group' : 'Create Attendance Group',
    bodyHtml: `
      <form id="group-modal-form">
        <div class="alert alert-error hidden" id="group-modal-err"></div>
        <div class="form-group">
          <label class="form-label" for="grp-name-input">Group Name <span class="required">*</span></label>
          <input type="text" id="grp-name-input" class="form-control" maxlength="120" value="${escapeHtml(existing?.name || '')}" placeholder="e.g., Computer Science Class" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="grp-desc-input">Description</label>
          <textarea id="grp-desc-input" class="form-control" maxlength="500" placeholder="Optional short description">${escapeHtml(existing?.description || '')}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline modal-cancel-btn">Cancel</button>
      <button type="submit" form="group-modal-form" class="btn btn-primary" id="grp-save-btn">${existing ? 'Save Changes' : 'Create Group'}</button>
    `,
  });

  overlay.querySelector('.modal-cancel-btn').addEventListener('click', close);
  const saveBtn = overlay.querySelector('#grp-save-btn');
  const errBox = overlay.querySelector('#group-modal-err');

  overlay.querySelector('#group-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const name = overlay.querySelector('#grp-name-input').value.trim();
    const description = overlay.querySelector('#grp-desc-input').value.trim();

    if (!name) {
      errBox.textContent = 'Group name is required.';
      errBox.classList.remove('hidden');
      return;
    }

    setButtonLoading(saveBtn, true, 'Saving...');
    try {
      if (existing) {
        const { error } = await supabase
          .from('attendance_groups')
          .update({ name, description })
          .eq('id', existing.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Group updated.', 'success');
      } else {
        const { data, error } = await supabase
          .from('attendance_groups')
          .insert({ user_id: auth.user.id, name, description })
          .select('id')
          .single();
        if (error) throw error;
        selectedTakeGroupId = data.id;
        selectedManageGroupId = data.id;
        showToast('Group created.', 'success');
      }
      close();
      await refreshGroups();
    } catch (err) {
      errBox.textContent = formatErrorMessage(err);
      errBox.classList.remove('hidden');
      setButtonLoading(saveBtn, false);
    }
  });
}

function openParticipantModal(existing = null) {
  const { overlay, close } = openModal({
    title: existing ? 'Edit Participant' : 'Add Participant',
    bodyHtml: `
      <form id="participant-modal-form">
        <div class="alert alert-error hidden" id="part-modal-err"></div>
        <div class="form-group">
          <label class="form-label" for="part-name-input">Full Name <span class="required">*</span></label>
          <input type="text" id="part-name-input" class="form-control" maxlength="120" value="${escapeHtml(existing?.full_name || '')}" placeholder="e.g., Arun Kumar" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="part-roll-input">Roll Number (optional)</label>
          <input type="text" id="part-roll-input" class="form-control" maxlength="40" value="${escapeHtml(existing?.roll_number || '')}" placeholder="e.g., 01" />
          <span class="form-hint">Must be unique within the same group when provided.</span>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline modal-cancel-btn">Cancel</button>
      <button type="submit" form="participant-modal-form" class="btn btn-primary" id="part-save-btn">${existing ? 'Save Changes' : 'Add Participant'}</button>
    `,
  });

  overlay.querySelector('.modal-cancel-btn').addEventListener('click', close);
  const saveBtn = overlay.querySelector('#part-save-btn');
  const errBox = overlay.querySelector('#part-modal-err');

  overlay.querySelector('#participant-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const full_name = overlay.querySelector('#part-name-input').value.trim();
    const roll_number = overlay.querySelector('#part-roll-input').value.trim() || null;

    if (!full_name) {
      errBox.textContent = 'Participant full name is required.';
      errBox.classList.remove('hidden');
      return;
    }

    // Client-side duplicate roll number check
    if (roll_number) {
      const dup = managedParticipants.find(
        (p) =>
          p.id !== existing?.id &&
          (p.roll_number || '').trim().toLowerCase() === roll_number.toLowerCase()
      );
      if (dup) {
        errBox.textContent = `Roll number "${roll_number}" is already assigned to ${dup.full_name} in this group.`;
        errBox.classList.remove('hidden');
        return;
      }
    }

    setButtonLoading(saveBtn, true, 'Saving...');
    try {
      if (existing) {
        const { error } = await supabase
          .from('participants')
          .update({ full_name, roll_number })
          .eq('id', existing.id)
          .eq('user_id', auth.user.id);
        if (error) throw error;
        showToast('Participant updated.', 'success');
      } else {
        const { error } = await supabase.from('participants').insert({
          user_id: auth.user.id,
          group_id: selectedManageGroupId,
          full_name,
          roll_number,
        });
        if (error) throw error;
        showToast('Participant added.', 'success');
      }
      close();
      await loadManagedParticipants();
      if (selectedTakeGroupId === selectedManageGroupId) await loadTakeAttendanceTable();
    } catch (err) {
      errBox.textContent =
        err.code === '23505'
          ? 'That roll number is already used in this group.'
          : formatErrorMessage(err);
      errBox.classList.remove('hidden');
      setButtonLoading(saveBtn, false);
    }
  });
}

/* ============================================================================
   TAB 3: HISTORY, REPORTS & SAFE CSV EXPORT
   ============================================================================ */
let lastHistoryRecords = [];

function wireHistoryControls() {
  document.getElementById('hist-apply-btn')?.addEventListener('click', loadHistoryAndReports);
  document.getElementById('export-csv-btn')?.addEventListener('click', exportAttendanceCsv);
}

async function loadHistoryAndReports() {
  const area = document.getElementById('history-table-area');
  const groupVal = document.getElementById('hist-group-filter')?.value || 'all';
  const fromDate = document.getElementById('hist-from-date')?.value || '';
  const toDate = document.getElementById('hist-to-date')?.value || '';
  const statusVal = document.getElementById('hist-status-filter')?.value || 'all';

  area.innerHTML = `<div style="display:flex;justify-content:center;padding:2.5rem;"><span class="spinner"></span></div>`;

  try {
    let query = supabase
      .from('attendance_records')
      .select(`
        id,
        attendance_date,
        status,
        comment,
        group_id,
        participant_id,
        attendance_groups ( name ),
        participants ( full_name, roll_number )
      `)
      .eq('user_id', auth.user.id)
      .order('attendance_date', { ascending: false })
      .limit(500);

    if (groupVal !== 'all') query = query.eq('group_id', groupVal);
    if (fromDate) query = query.gte('attendance_date', fromDate);
    if (toDate) query = query.lte('attendance_date', toDate);
    if (statusVal !== 'all') query = query.eq('status', statusVal);

    const { data, error } = await query;
    if (error) throw error;

    lastHistoryRecords = data || [];
    renderReports(lastHistoryRecords);

    if (lastHistoryRecords.length === 0) {
      area.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('barChart', 26)}</div>
          <h3>No attendance history found</h3>
          <p>No records match your selected filters.</p>
        </div>
      `;
      return;
    }

    area.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Group</th>
              <th>Roll No</th>
              <th>Participant</th>
              <th>Status</th>
              <th>Comment</th>
              <th style="text-align:right;">Edit</th>
            </tr>
          </thead>
          <tbody>
            ${lastHistoryRecords
              .map((r) => {
                const badgeClass =
                  r.status === 'present' ? 'badge-success'
                  : r.status === 'absent' ? 'badge-danger'
                  : r.status === 'late' ? 'badge-warning'
                  : 'badge-info';

                return `
                  <tr>
                    <td>${escapeHtml(formatDate(r.attendance_date))}</td>
                    <td>${escapeHtml(r.attendance_groups?.name || '—')}</td>
                    <td>${escapeHtml(r.participants?.roll_number || '—')}</td>
                    <td><strong>${escapeHtml(r.participants?.full_name || '—')}</strong></td>
                    <td><span class="badge ${badgeClass}">${escapeHtml(r.status[0].toUpperCase() + r.status.slice(1))}</span></td>
                    <td>${escapeHtml(r.comment || '')}</td>
                    <td style="text-align:right;">
                      <button type="button" class="btn-icon btn-icon-sm" data-edit-rec="${escapeHtml(r.id)}" aria-label="Edit attendance record">${icon('edit', 15)}</button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    area.querySelectorAll('[data-edit-rec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = lastHistoryRecords.find((r) => r.id === btn.dataset.editRec);
        if (rec) openEditRecordModal(rec);
      });
    });
  } catch (err) {
    area.innerHTML = `<div class="alert alert-error">${icon('alertCircle', 19)}<div>${escapeHtml(formatErrorMessage(err))}</div></div>`;
  }
}

function openEditRecordModal(rec) {
  const { overlay, close } = openModal({
    title: 'Edit Attendance Record',
    size: 'sm',
    bodyHtml: `
      <form id="edit-rec-form">
        <p style="font-size:0.88rem;color:var(--text-secondary);margin-bottom:1rem;">
          <strong>${escapeHtml(rec.participants?.full_name || '')}</strong> · ${escapeHtml(formatDate(rec.attendance_date))}
        </p>
        <div class="form-group">
          <label class="form-label" for="rec-status-select">Status</label>
          <select id="rec-status-select" class="form-control">
            ${['present', 'absent', 'late', 'excused']
              .map(
                (st) => `<option value="${st}" ${rec.status === st ? 'selected' : ''}>${st[0].toUpperCase() + st.slice(1)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="rec-comment-input">Comment</label>
          <input type="text" id="rec-comment-input" class="form-control" maxlength="300" value="${escapeHtml(rec.comment || '')}" />
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline modal-cancel-btn">Cancel</button>
      <button type="submit" form="edit-rec-form" class="btn btn-primary" id="rec-save-btn">Update</button>
    `,
  });

  overlay.querySelector('.modal-cancel-btn').addEventListener('click', close);
  const saveBtn = overlay.querySelector('#rec-save-btn');

  overlay.querySelector('#edit-rec-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setButtonLoading(saveBtn, true, 'Saving...');
    try {
      const { error } = await supabase
        .from('attendance_records')
        .update({
          status: overlay.querySelector('#rec-status-select').value,
          comment: overlay.querySelector('#rec-comment-input').value.trim(),
        })
        .eq('id', rec.id)
        .eq('user_id', auth.user.id);
      if (error) throw error;
      showToast('Attendance record updated.', 'success');
      close();
      await Promise.all([loadHistoryAndReports(), loadTakeAttendanceTable()]);
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
      setButtonLoading(saveBtn, false);
    }
  });
}

function renderReports(records) {
  const dailyEl = document.getElementById('report-daily-monthly');
  const partEl = document.getElementById('report-participant-pct');

  const overall = calculateAttendanceStats(records);

  // Group by month
  const byMonth = new Map();
  // Group by group name
  const byGroup = new Map();
  // Group by participant
  const byParticipant = new Map();

  for (const r of records) {
    const monthKey = (r.attendance_date || '').slice(0, 7);
    if (!byMonth.has(monthKey)) byMonth.set(monthKey, []);
    byMonth.get(monthKey).push(r);

    const gName = r.attendance_groups?.name || 'Unknown';
    if (!byGroup.has(gName)) byGroup.set(gName, []);
    byGroup.get(gName).push(r);

    const pKey = r.participant_id;
    if (!byParticipant.has(pKey)) {
      byParticipant.set(pKey, {
        label: `${r.participants?.roll_number || ''} ${r.participants?.full_name || 'Unknown'}`.trim(),
        records: [],
      });
    }
    byParticipant.get(pKey).records.push(r);
  }

  if (records.length === 0) {
    dailyEl.innerHTML = '<p style="color:var(--text-secondary);font-size:0.88rem;">No records to summarize yet.</p>';
    partEl.innerHTML = '<p style="color:var(--text-secondary);font-size:0.88rem;">No participant stats yet.</p>';
    return;
  }

  const groupBars = Array.from(byGroup.entries())
    .map(([name, list]) => {
      const st = calculateAttendanceStats(list);
      return `
        <div class="report-bar-item">
          <div class="report-bar-head"><span><strong>${escapeHtml(name)}</strong></span><span>${st.percentage ?? 0}% (${st.totalMarked})</span></div>
          <div class="progress-track"><div class="progress-fill primary" style="width:${st.percentage ?? 0}%"></div></div>
        </div>
      `;
    })
    .join('');

  const monthBars = Array.from(byMonth.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6)
    .map(([month, list]) => {
      const st = calculateAttendanceStats(list);
      return `
        <div class="report-bar-item">
          <div class="report-bar-head"><span>${escapeHtml(month)}</span><span>${st.percentage ?? 0}% (${st.present + st.late}/${st.totalMarked})</span></div>
          <div class="progress-track"><div class="progress-fill present" style="width:${st.percentage ?? 0}%"></div></div>
        </div>
      `;
    })
    .join('');

  dailyEl.innerHTML = `
    <p style="font-size:0.86rem;color:var(--text-secondary);margin-bottom:0.85rem;">
      Overall: <strong>${overall.percentage ?? 0}%</strong> (${overall.present} present, ${overall.late} late, ${overall.absent} absent, ${overall.excused} excused)
    </p>
    <h4 style="font-size:0.84rem;color:var(--text-secondary);margin:0.75rem 0 0.45rem;text-transform:uppercase;">By Group</h4>
    ${groupBars}
    <h4 style="font-size:0.84rem;color:var(--text-secondary);margin:1rem 0 0.45rem;text-transform:uppercase;">Monthly Summary</h4>
    ${monthBars}
  `;

  partEl.innerHTML = Array.from(byParticipant.values())
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(({ label, records: list }) => {
      const st = calculateAttendanceStats(list);
      const fillClass = getPctFillClass(st.percentage);
      return `
        <div class="report-bar-item">
          <div class="report-bar-head">
            <span><strong>${escapeHtml(label)}</strong></span>
            <span><strong class="${getPctColorClass(st.percentage)}">${st.percentage ?? 0}%</strong> <span style="color:var(--text-secondary);font-size:0.78rem;">(${st.present + st.late}/${st.totalMarked} · P:${st.present} L:${st.late} A:${st.absent} E:${st.excused})</span></span>
          </div>
          <div class="progress-track"><div class="progress-fill ${fillClass}" style="width:${st.percentage ?? 0}%"></div></div>
        </div>
      `;
    })
    .join('');
}

function exportAttendanceCsv() {
  if (lastHistoryRecords.length === 0) {
    showToast('No attendance records available to export for the selected filters.', 'warning');
    return;
  }

  const header = ['Date', 'Group', 'Roll Number', 'Participant Name', 'Status', 'Comment'];
  const lines = [header.map(csvEscapeSafe).join(',')];

  for (const r of lastHistoryRecords) {
    lines.push(
      [
        r.attendance_date,
        r.attendance_groups?.name || '',
        r.participants?.roll_number || '',
        r.participants?.full_name || '',
        r.status,
        r.comment || '',
      ]
        .map(csvEscapeSafe)
        .join(',')
    );
  }

  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `dictator-notes-attendance-${getTodayDateInputValue()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  showToast(`Exported ${lastHistoryRecords.length} record(s) to CSV.`, 'success');
}

initAttendance();
