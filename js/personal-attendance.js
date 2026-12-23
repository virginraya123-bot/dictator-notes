/**
 * Dictator Notes — Personal 8-Period Course Attendance Controller
 * One day has 8 periods (Period 1 to Period 8).
 * Each period is assigned a course and a status (Present / Absent / Late / Excused).
 * Every marked period counts as 1 class/mark toward that course and overall percentage.
 *
 * Data is stored per authenticated user in localStorage so existing Supabase
 * tables and all other pages remain completely untouched.
 */

import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import {
  calculateAttendanceStats,
  confirmDialog,
  csvEscapeSafe,
  escapeHtml,
  formatDate,
  generateId,
  getTodayDateInputValue,
  openModal,
  showToast,
} from './utils.js';
import { icon } from './icons.js';

const PERIODS_PER_DAY = 8;

let auth = null;
let storageKey = '';
let selectedDate = getTodayDateInputValue();

/**
 * State schema stored in localStorage:
 * {
 *   courses: [{ id, name, code, targetPct, createdAt }],
 *   periods: {
 *     [dateStr]: {
 *       "1": { courseId: "...", status: "present"|"absent"|"late"|"excused" },
 *       ...
 *       "8": { courseId: "...", status: "present"|"absent"|"late"|"excused" }
 *     }
 *   }
 * }
 */
let state = {
  courses: [],
  periods: {},
};

async function initPersonalAttendance() {
  auth = await requireAuth();
  if (!auth) return;

  await renderAppLayout({
    activePage: 'personal-attendance',
    pageTitle: 'Personal Attendance',
    auth,
  });

  storageKey = `notespace-personal-attendance-${auth.user.id}`;
  loadState();

  const dateInput = document.getElementById('pa-date-input');
  if (dateInput) dateInput.value = selectedDate;

  wireEvents();
  renderAll();
}

function loadState() {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      state = { courses: [], periods: {} };
      return;
    }
    const parsed = JSON.parse(raw);
    const courses = Array.isArray(parsed.courses) ? parsed.courses : [];
    const periods = parsed.periods && typeof parsed.periods === 'object' ? parsed.periods : {};

    // Seamless migration if the user previously saved the old 1-per-course-per-day `records` format
    if (!parsed.periods && parsed.records && typeof parsed.records === 'object') {
      for (const [dateStr, dayMap] of Object.entries(parsed.records)) {
        let pNum = 1;
        periods[dateStr] = {};
        for (const [courseId, status] of Object.entries(dayMap || {})) {
          if (status && pNum <= PERIODS_PER_DAY) {
            periods[dateStr][String(pNum)] = { courseId, status };
            pNum += 1;
          }
        }
        if (Object.keys(periods[dateStr]).length === 0) {
          delete periods[dateStr];
        }
      }
      state = { courses, periods };
      saveState();
      return;
    }

    state = { courses, periods };
  } catch {
    state = { courses: [], periods: {} };
  }
}

function saveState() {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function shiftDate(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getValidCourseIds() {
  return new Set(state.courses.map((c) => c.id));
}

function getPeriodSlot(dateStr, periodNum) {
  return state.periods[dateStr]?.[String(periodNum)] || null;
}

function setPeriodSlot(dateStr, periodNum, courseId, status) {
  const key = String(periodNum);
  if (!state.periods[dateStr]) state.periods[dateStr] = {};

  if (!courseId) {
    delete state.periods[dateStr][key];
  } else {
    state.periods[dateStr][key] = {
      courseId,
      status: status || '',
    };
  }

  if (Object.keys(state.periods[dateStr]).length === 0) {
    delete state.periods[dateStr];
  }
  saveState();
}

/**
 * Returns every marked period record (status present/absent/late/excused) for one course.
 */
function getCourseRecords(courseId) {
  const list = [];
  for (const daySlots of Object.values(state.periods)) {
    for (const slot of Object.values(daySlots || {})) {
      if (slot?.courseId === courseId && slot.status) {
        list.push({ status: slot.status });
      }
    }
  }
  return list;
}

/**
 * Returns every marked period record across all valid courses and days.
 */
function getAllRecordsList() {
  const validIds = getValidCourseIds();
  const list = [];
  for (const daySlots of Object.values(state.periods)) {
    for (const slot of Object.values(daySlots || {})) {
      if (slot && validIds.has(slot.courseId) && slot.status) {
        list.push({ status: slot.status });
      }
    }
  }
  return list;
}

/**
 * Returns marked period records for a specific date.
 */
function getDayRecordsList(dateStr) {
  const validIds = getValidCourseIds();
  const daySlots = state.periods[dateStr] || {};
  const list = [];
  for (const slot of Object.values(daySlots)) {
    if (slot && validIds.has(slot.courseId) && slot.status) {
      list.push({ status: slot.status, courseId: slot.courseId });
    }
  }
  return list;
}

/**
 * Counts how many periods are assigned to each course on a specific date.
 */
function getDayBreakdownByCourse(dateStr) {
  const validIds = getValidCourseIds();
  const daySlots = state.periods[dateStr] || {};
  const map = new Map(); // courseId -> { total, present, late, absent, excused, unmarked }

  for (const slot of Object.values(daySlots)) {
    if (!slot || !validIds.has(slot.courseId)) continue;
    if (!map.has(slot.courseId)) {
      map.set(slot.courseId, { total: 0, present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 });
    }
    const entry = map.get(slot.courseId);
    entry.total += 1;
    if (slot.status === 'present') entry.present += 1;
    else if (slot.status === 'late') entry.late += 1;
    else if (slot.status === 'absent') entry.absent += 1;
    else if (slot.status === 'excused') entry.excused += 1;
    else entry.unmarked += 1;
  }
  return map;
}

function getPctLevel(pct, target = 75) {
  if (pct === null || pct === undefined) return '';
  if (pct >= target) return 'good';
  if (pct >= Math.max(50, target - 15)) return 'mid';
  return 'low';
}

function getStatusBadgeClass(status) {
  if (status === 'present') return 'badge-success';
  if (status === 'absent') return 'badge-danger';
  if (status === 'late') return 'badge-warning';
  return 'badge-info';
}

function formatStatus(status) {
  if (!status) return 'Not Marked';
  return status[0].toUpperCase() + status.slice(1);
}

function classesNeededForTarget(attended, total, targetPct) {
  if (!targetPct || targetPct >= 100 || total === 0) return null;
  if ((attended / total) * 100 >= targetPct) return 0;
  const t = targetPct / 100;
  return Math.max(0, Math.ceil((t * total - attended) / (1 - t)));
}

function wireEvents() {
  // Add course form
  const form = document.getElementById('pa-add-course-form');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('pa-course-name');
    const codeInput = document.getElementById('pa-course-code');
    const targetInput = document.getElementById('pa-course-target');

    const name = nameInput.value.trim();
    const code = codeInput.value.trim();
    const rawTarget = Number(targetInput.value);
    const targetPct = Number.isFinite(rawTarget) ? Math.min(100, Math.max(1, Math.round(rawTarget))) : 75;

    if (!name) {
      showToast('Please enter a course name.', 'warning');
      nameInput.focus();
      return;
    }

    if (state.courses.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showToast(`Course "${name}" is already in your attendance sheet.`, 'warning');
      return;
    }

    state.courses.push({
      id: generateId(),
      name,
      code,
      targetPct,
      createdAt: new Date().toISOString(),
    });
    saveState();

    nameInput.value = '';
    codeInput.value = '';
    targetInput.value = '75';
    nameInput.focus();
    showToast(`Added "${name}". Now assign it to any of the 8 periods below.`, 'success');
    renderAll();
  });

  // Date navigation
  const dateInput = document.getElementById('pa-date-input');
  dateInput?.addEventListener('change', (e) => {
    if (e.target.value) {
      selectedDate = e.target.value;
      renderAll();
    }
  });

  document.getElementById('pa-prev-day-btn')?.addEventListener('click', () => {
    selectedDate = shiftDate(selectedDate, -1);
    dateInput.value = selectedDate;
    renderAll();
  });

  document.getElementById('pa-next-day-btn')?.addEventListener('click', () => {
    selectedDate = shiftDate(selectedDate, 1);
    dateInput.value = selectedDate;
    renderAll();
  });

  document.getElementById('pa-today-btn')?.addEventListener('click', () => {
    selectedDate = getTodayDateInputValue();
    dateInput.value = selectedDate;
    renderAll();
  });

  // Copy courses from the most recent previous recorded day (leaves status blank so user can mark fresh)
  document.getElementById('pa-copy-prev-btn')?.addEventListener('click', () => {
    const prevDates = Object.keys(state.periods)
      .filter((d) => d < selectedDate && Object.keys(state.periods[d] || {}).length > 0)
      .sort((a, b) => b.localeCompare(a));

    if (prevDates.length === 0) {
      showToast('No previous day timetable found to copy from.', 'info');
      return;
    }

    const srcSlots = state.periods[prevDates[0]];
    const validIds = getValidCourseIds();
    let copied = 0;

    if (!state.periods[selectedDate]) state.periods[selectedDate] = {};
    for (let p = 1; p <= PERIODS_PER_DAY; p += 1) {
      const slot = srcSlots[String(p)];
      if (slot && validIds.has(slot.courseId)) {
        state.periods[selectedDate][String(p)] = {
          courseId: slot.courseId,
          status: state.periods[selectedDate][String(p)]?.status || '',
        };
        copied += 1;
      }
    }
    saveState();
    showToast(`Copied ${copied} period(s) from ${formatDate(prevDates[0])}.`, 'success');
    renderAll();
  });

  // Mark all assigned periods Present / Absent
  document.getElementById('pa-mark-all-present-btn')?.addEventListener('click', () => {
    const daySlots = state.periods[selectedDate];
    if (!daySlots || Object.keys(daySlots).length === 0) {
      showToast('Assign a course to at least one period first.', 'warning');
      return;
    }
    for (const slot of Object.values(daySlots)) {
      if (slot?.courseId) slot.status = 'present';
    }
    saveState();
    showToast(`Marked all assigned periods Present for ${formatDate(selectedDate)}.`, 'success');
    renderAll();
  });

  document.getElementById('pa-mark-all-absent-btn')?.addEventListener('click', () => {
    const daySlots = state.periods[selectedDate];
    if (!daySlots || Object.keys(daySlots).length === 0) {
      showToast('Assign a course to at least one period first.', 'warning');
      return;
    }
    for (const slot of Object.values(daySlots)) {
      if (slot?.courseId) slot.status = 'absent';
    }
    saveState();
    showToast(`Marked all assigned periods Absent for ${formatDate(selectedDate)}.`, 'info');
    renderAll();
  });

  document.getElementById('pa-save-day-btn')?.addEventListener('click', () => {
    saveState();
    const dayStats = calculateAttendanceStats(getDayRecordsList(selectedDate));
    showToast(
      dayStats.totalMarked > 0
        ? `Saved ${dayStats.totalMarked}/${PERIODS_PER_DAY} marked period(s) for ${formatDate(selectedDate)}.`
        : `No marked periods yet for ${formatDate(selectedDate)}.`,
      dayStats.totalMarked > 0 ? 'success' : 'info'
    );
  });

  // Export CSV
  document.getElementById('pa-export-csv-btn')?.addEventListener('click', exportCsv);
}

function renderAll() {
  renderOverallSummary();
  renderDailyPeriodSheet();
  renderCoursesBreakdown();
  renderHistory();
}

function renderOverallSummary() {
  const stats = calculateAttendanceStats(getAllRecordsList());
  const donut = document.getElementById('pa-overall-donut');
  const pctEl = document.getElementById('pa-overall-pct');

  const pct = stats.percentage;
  const donutColor =
    pct === null ? 'var(--primary)'
    : pct >= 75 ? 'var(--success)'
    : pct >= 50 ? 'var(--warning)'
    : 'var(--danger)';

  if (donut) {
    donut.style.setProperty('--pct', pct !== null ? String(pct) : '0');
    donut.style.setProperty('--donut-color', donutColor);
  }
  if (pctEl) {
    pctEl.textContent = pct !== null ? `${pct}%` : '—';
    pctEl.className = pct !== null ? `pa-pct-${getPctLevel(pct, 75)}` : '';
  }

  document.getElementById('pa-stat-courses').textContent = String(state.courses.length);
  document.getElementById('pa-stat-marked').textContent = String(stats.totalMarked);
  document.getElementById('pa-stat-present').textContent = String(stats.present);
  document.getElementById('pa-stat-late').textContent = String(stats.late);
  document.getElementById('pa-stat-absent').textContent = String(stats.absent);
  document.getElementById('pa-stat-excused').textContent = String(stats.excused);
}

function renderDailyPeriodSheet() {
  const area = document.getElementById('pa-sheet-area');
  const pillsEl = document.getElementById('pa-day-course-pills');
  const quickActions = document.getElementById('pa-quick-actions');
  const sub = document.getElementById('pa-sheet-subtitle');
  const dayBadge = document.getElementById('pa-day-summary-badge');

  if (sub) {
    sub.textContent = `8-Period sheet for ${formatDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} — each marked period counts as 1 class.`;
  }

  const dayStats = calculateAttendanceStats(getDayRecordsList(selectedDate));
  if (dayBadge) {
    dayBadge.textContent =
      dayStats.totalMarked > 0
        ? `Day: ${dayStats.percentage}% (${dayStats.totalMarked}/${PERIODS_PER_DAY} periods marked)`
        : `0/${PERIODS_PER_DAY} periods marked`;
  }

  if (state.courses.length === 0) {
    quickActions?.classList.add('hidden');
    pillsEl?.classList.add('hidden');
    area.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${icon('calendar', 28)}</div>
        <h3>Add your courses first</h3>
        <p>Add your courses above, then assign each of the 8 periods for the day and mark attendance.</p>
      </div>
    `;
    return;
  }

  quickActions?.classList.remove('hidden');

  // Show today's per-course period count summary pills
  const dayCourseMap = getDayBreakdownByCourse(selectedDate);
  if (dayCourseMap.size > 0 && pillsEl) {
    pillsEl.classList.remove('hidden');
    const courseById = new Map(state.courses.map((c) => [c.id, c]));
    const pills = Array.from(dayCourseMap.entries()).map(([cid, counts]) => {
      const c = courseById.get(cid);
      const parts = [];
      if (counts.present) parts.push(`${counts.present}P`);
      if (counts.late) parts.push(`${counts.late}L`);
      if (counts.absent) parts.push(`${counts.absent}A`);
      if (counts.excused) parts.push(`${counts.excused}E`);
      if (counts.unmarked) parts.push(`${counts.unmarked} unmarked`);
      return `
        <span class="pa-day-pill">
          <strong>${escapeHtml(c?.code || c?.name || 'Course')}</strong>
          <span>${counts.total} ${counts.total === 1 ? 'period' : 'periods'}</span>
          <span class="pa-pill-sub">(${parts.join(', ')})</span>
        </span>
      `;
    });
    pillsEl.innerHTML = `<strong style="color:var(--text-secondary);">Today by course:</strong> ${pills.join('')}`;
  } else if (pillsEl) {
    pillsEl.classList.add('hidden');
  }

  // Build 8-period table rows
  const validIds = getValidCourseIds();
  const rowsHtml = [];

  for (let pNum = 1; pNum <= PERIODS_PER_DAY; pNum += 1) {
    const slot = getPeriodSlot(selectedDate, pNum);
    const courseId = slot && validIds.has(slot.courseId) ? slot.courseId : '';
    const status = courseId ? slot.status || '' : '';
    const cStats = courseId ? calculateAttendanceStats(getCourseRecords(courseId)) : null;
    const level = cStats ? getPctLevel(cStats.percentage, state.courses.find((c) => c.id === courseId)?.targetPct || 75) : '';

    const courseOptions =
      `<option value="">— Free / Select Course —</option>` +
      state.courses
        .map(
          (c) =>
            `<option value="${escapeHtml(c.id)}" ${c.id === courseId ? 'selected' : ''}>${escapeHtml(c.name)}${c.code ? ` (${escapeHtml(c.code)})` : ''}</option>`
        )
        .join('');

    rowsHtml.push(`
      <tr>
        <td><span class="pa-period-badge">Period ${pNum}</span></td>
        <td>
          <select class="form-control pa-period-course-select" data-period-course="${pNum}" aria-label="Course for Period ${pNum}">
            ${courseOptions}
          </select>
        </td>
        <td>
          ${
            courseId
              ? `
                <div class="pa-status-group" role="group" aria-label="Attendance status for Period ${pNum}">
                  ${['present', 'absent', 'late', 'excused']
                    .map(
                      (st) => `
                        <button
                          type="button"
                          class="pa-status-btn is-${st} ${status === st ? 'active' : ''}"
                          data-period="${pNum}"
                          data-status="${st}"
                          aria-pressed="${status === st}"
                        >${formatStatus(st)}</button>
                      `
                    )
                    .join('')}
                  <button type="button" class="pa-clear-btn" data-clear-period="${pNum}" title="Clear Period ${pNum}" aria-label="Clear Period ${pNum}">${icon('x', 15)}</button>
                </div>
              `
              : `<span style="color:var(--text-muted);font-size:0.84rem;">Select a course to mark</span>`
          }
        </td>
        <td>
          ${
            status
              ? `<span class="badge ${getStatusBadgeClass(status)}">${escapeHtml(formatStatus(status))}</span>`
              : courseId
                ? `<span class="badge badge-neutral">Not Marked</span>`
                : `<span style="color:var(--text-muted);">—</span>`
          }
        </td>
        <td>
          ${
            cStats
              ? `
                <div class="pa-inline-pct">
                  <div class="pa-inline-pct-top">
                    <strong class="${level ? `pa-pct-${level}` : ''}">${cStats.percentage !== null ? `${cStats.percentage}%` : '—'}</strong>
                    <span class="pa-inline-pct-sub">${cStats.present + cStats.late}/${cStats.totalMarked} periods</span>
                  </div>
                  <div class="pa-progress-track">
                    <div class="pa-progress-fill ${level || 'good'}" style="width:${cStats.percentage ?? 0}%"></div>
                  </div>
                </div>
              `
              : `<span style="color:var(--text-muted);">—</span>`
          }
        </td>
      </tr>
    `);
  }

  area.innerHTML = `
    <div class="pa-table-wrap">
      <table class="pa-table">
        <thead>
          <tr>
            <th style="width:105px;">Period</th>
            <th style="width:230px;">Course</th>
            <th>Mark Status (1 Period = 1 Mark)</th>
            <th style="width:115px;">Marked</th>
            <th style="width:155px;">Course %</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml.join('')}
        </tbody>
      </table>
    </div>
  `;

  // Wire course dropdowns
  area.querySelectorAll('[data-period-course]').forEach((select) => {
    select.addEventListener('change', () => {
      const pNum = select.dataset.periodCourse;
      const newCourseId = select.value;
      const prev = getPeriodSlot(selectedDate, pNum);
      if (!newCourseId) {
        setPeriodSlot(selectedDate, pNum, '', '');
      } else {
        // Default new course assignment to empty status (or keep status if just changing course)
        setPeriodSlot(selectedDate, pNum, newCourseId, prev?.status || 'present');
      }
      renderAll();
    });
  });

  // Wire status buttons
  area.querySelectorAll('.pa-status-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pNum = btn.dataset.period;
      const slot = getPeriodSlot(selectedDate, pNum);
      if (!slot?.courseId) return;
      setPeriodSlot(selectedDate, pNum, slot.courseId, btn.dataset.status);
      renderAll();
    });
  });

  // Wire clear period buttons
  area.querySelectorAll('[data-clear-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setPeriodSlot(selectedDate, btn.dataset.clearPeriod, '', '');
      renderAll();
    });
  });
}

function renderCoursesBreakdown() {
  const area = document.getElementById('pa-courses-breakdown-area');
  const badge = document.getElementById('pa-course-count-badge');
  if (badge) {
    badge.textContent = `${state.courses.length} ${state.courses.length === 1 ? 'Course' : 'Courses'}`;
  }

  if (state.courses.length === 0) {
    area.innerHTML = `<p style="color:var(--text-secondary);font-size:0.9rem;">Add courses above to see each course's attendance percentage here.</p>`;
    return;
  }

  area.innerHTML = `
    <div class="pa-courses-grid">
      ${state.courses
        .map((c) => {
          const st = calculateAttendanceStats(getCourseRecords(c.id));
          const target = c.targetPct || 75;
          const level = getPctLevel(st.percentage, target);
          const attended = st.present + st.late;
          const needed = classesNeededForTarget(attended, st.totalMarked, target);

          let hintHtml = `<div class="pa-target-hint">Target: ${target}% &middot; Mark periods daily to track progress.</div>`;
          if (st.totalMarked > 0 && st.percentage >= target) {
            hintHtml = `<div class="pa-target-hint" style="background:var(--success-bg);color:var(--success-dark);">On track! Above your ${target}% target.</div>`;
          } else if (needed !== null && needed > 0) {
            hintHtml = `<div class="pa-target-hint warn">Below ${target}% target. Attend the next <strong>${needed}</strong> period${needed === 1 ? '' : 's'} to reach ${target}%.</div>`;
          } else if (st.totalMarked > 0) {
            hintHtml = `<div class="pa-target-hint warn">Below ${target}% target.</div>`;
          }

          return `
            <article class="pa-course-card ${level ? `status-${level}` : ''}">
              <div class="pa-course-card-head">
                <div>
                  <div class="pa-course-card-title">${escapeHtml(c.name)}</div>
                  <div class="pa-course-card-code">${c.code ? escapeHtml(c.code) : 'No code'} &middot; Target ${target}%</div>
                </div>
                <div style="display:flex;gap:0.2rem;">
                  <button type="button" class="btn-icon btn-icon-sm" data-edit-course="${escapeHtml(c.id)}" aria-label="Edit ${escapeHtml(c.name)}">${icon('edit', 15)}</button>
                  <button type="button" class="btn-icon btn-icon-sm" data-del-course="${escapeHtml(c.id)}" aria-label="Delete ${escapeHtml(c.name)}" style="color:var(--danger);">${icon('trash', 15)}</button>
                </div>
              </div>

              <div class="pa-course-pct-row">
                <div class="pa-course-pct-big ${level ? `pa-pct-${level}` : ''}">${st.percentage !== null ? `${st.percentage}%` : '—'}</div>
                <span style="font-size:0.82rem;color:var(--text-secondary);font-weight:600;">${attended}/${st.totalMarked} periods</span>
              </div>

              <div class="pa-progress-track">
                <div class="pa-progress-fill ${level || 'good'}" style="width:${st.percentage ?? 0}%"></div>
              </div>

              <div class="pa-course-counts">
                <span class="pa-count-chip p">Present: ${st.present}</span>
                <span class="pa-count-chip l">Late: ${st.late}</span>
                <span class="pa-count-chip a">Absent: ${st.absent}</span>
                <span class="pa-count-chip e">Excused: ${st.excused}</span>
              </div>

              ${hintHtml}
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  area.querySelectorAll('[data-edit-course]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const course = state.courses.find((c) => c.id === btn.dataset.editCourse);
      if (course) openEditCourseModal(course);
    });
  });

  area.querySelectorAll('[data-del-course]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const course = state.courses.find((c) => c.id === btn.dataset.delCourse);
      if (!course) return;
      const confirmed = await confirmDialog({
        title: 'Delete course?',
        message: `Remove "${course.name}" and all of its marked period records?`,
        confirmText: 'Delete Course',
        danger: true,
      });
      if (!confirmed) return;

      state.courses = state.courses.filter((c) => c.id !== course.id);
      for (const dateStr of Object.keys(state.periods)) {
        for (const pKey of Object.keys(state.periods[dateStr])) {
          if (state.periods[dateStr][pKey]?.courseId === course.id) {
            delete state.periods[dateStr][pKey];
          }
        }
        if (Object.keys(state.periods[dateStr]).length === 0) {
          delete state.periods[dateStr];
        }
      }
      saveState();
      showToast(`Deleted "${course.name}".`, 'success');
      renderAll();
    });
  });
}

function openEditCourseModal(course) {
  const { overlay, close } = openModal({
    title: 'Edit Course',
    size: 'sm',
    bodyHtml: `
      <form id="pa-edit-course-form">
        <div class="form-group">
          <label class="form-label" for="pa-edit-name">Course Name <span class="required">*</span></label>
          <input type="text" id="pa-edit-name" class="form-control" maxlength="100" value="${escapeHtml(course.name)}" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="pa-edit-code">Course Code</label>
          <input type="text" id="pa-edit-code" class="form-control" maxlength="24" value="${escapeHtml(course.code || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="pa-edit-target">Target Attendance %</label>
          <input type="number" id="pa-edit-target" class="form-control" min="1" max="100" value="${escapeHtml(course.targetPct || 75)}" />
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline modal-cancel-btn">Cancel</button>
      <button type="submit" form="pa-edit-course-form" class="btn btn-primary">Save Changes</button>
    `,
  });

  overlay.querySelector('.modal-cancel-btn').addEventListener('click', close);
  overlay.querySelector('#pa-edit-course-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const newName = overlay.querySelector('#pa-edit-name').value.trim();
    const newCode = overlay.querySelector('#pa-edit-code').value.trim();
    const rawTarget = Number(overlay.querySelector('#pa-edit-target').value);
    const newTarget = Number.isFinite(rawTarget) ? Math.min(100, Math.max(1, Math.round(rawTarget))) : 75;

    if (!newName) {
      showToast('Course name cannot be empty.', 'warning');
      return;
    }

    if (state.courses.some((c) => c.id !== course.id && c.name.toLowerCase() === newName.toLowerCase())) {
      showToast(`Another course named "${newName}" already exists.`, 'warning');
      return;
    }

    course.name = newName;
    course.code = newCode;
    course.targetPct = newTarget;
    saveState();
    showToast('Course updated.', 'success');
    close();
    renderAll();
  });
}

function renderHistory() {
  const area = document.getElementById('pa-history-area');
  const badge = document.getElementById('pa-history-count-badge');

  const dates = Object.keys(state.periods)
    .filter((d) => getDayRecordsList(d).length > 0)
    .sort((a, b) => b.localeCompare(a));

  if (badge) {
    badge.textContent = `${dates.length} ${dates.length === 1 ? 'Day' : 'Days'}`;
  }

  if (dates.length === 0 || state.courses.length === 0) {
    area.innerHTML = `<p style="color:var(--text-secondary);font-size:0.9rem;">No daily history recorded yet. Mark periods above to build your history.</p>`;
    return;
  }

  area.innerHTML = `
    <div class="pa-table-wrap">
      <table class="pa-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Marked</th>
            ${state.courses.map((c) => `<th>${escapeHtml(c.code || c.name)}</th>`).join('')}
            <th>Day %</th>
          </tr>
        </thead>
        <tbody>
          ${dates
            .map((dateStr) => {
              const byCourse = getDayBreakdownByCourse(dateStr);
              const dayStats = calculateAttendanceStats(getDayRecordsList(dateStr));
              const level = getPctLevel(dayStats.percentage, 75);

              return `
                <tr>
                  <td style="white-space:nowrap;">
                    <button type="button" class="pa-history-date-link" data-jump-date="${escapeHtml(dateStr)}">${escapeHtml(formatDate(dateStr))}</button>
                  </td>
                  <td style="white-space:nowrap;font-weight:600;color:var(--text-secondary);">${dayStats.totalMarked}/${PERIODS_PER_DAY}</td>
                  ${state.courses
                    .map((c) => {
                      const cnt = byCourse.get(c.id);
                      if (!cnt || cnt.total - cnt.unmarked === 0) {
                        return '<td><span style="color:var(--text-muted);">—</span></td>';
                      }
                      const chips = [];
                      if (cnt.present) chips.push(`<span class="pa-count-chip p">${cnt.present}P</span>`);
                      if (cnt.late) chips.push(`<span class="pa-count-chip l">${cnt.late}L</span>`);
                      if (cnt.absent) chips.push(`<span class="pa-count-chip a">${cnt.absent}A</span>`);
                      if (cnt.excused) chips.push(`<span class="pa-count-chip e">${cnt.excused}E</span>`);
                      return `<td><div class="pa-hist-cell-counts">${chips.join('')}</div></td>`;
                    })
                    .join('')}
                  <td><strong class="${level ? `pa-pct-${level}` : ''}">${dayStats.percentage !== null ? `${dayStats.percentage}%` : '—'}</strong></td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  area.querySelectorAll('[data-jump-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedDate = btn.dataset.jumpDate;
      const dateInput = document.getElementById('pa-date-input');
      if (dateInput) dateInput.value = selectedDate;
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function exportCsv() {
  const dates = Object.keys(state.periods).sort((a, b) => b.localeCompare(a));
  if (state.courses.length === 0 || dates.length === 0) {
    showToast('No personal attendance records available to export yet.', 'warning');
    return;
  }

  const courseById = new Map(state.courses.map((c) => [c.id, c]));
  const lines = [['Date', 'Period', 'Course Name', 'Course Code', 'Status'].map(csvEscapeSafe).join(',')];

  for (const dateStr of dates) {
    const daySlots = state.periods[dateStr] || {};
    for (let p = 1; p <= PERIODS_PER_DAY; p += 1) {
      const slot = daySlots[String(p)];
      if (!slot || !slot.status) continue;
      const c = courseById.get(slot.courseId);
      if (!c) continue;
      lines.push([dateStr, `Period ${p}`, c.name, c.code || '', slot.status].map(csvEscapeSafe).join(','));
    }
  }

  lines.push('');
  lines.push(['Course Summary', 'Course Code', 'Present Periods', 'Late Periods', 'Absent Periods', 'Excused Periods', 'Total Periods', 'Attendance %'].map(csvEscapeSafe).join(','));
  for (const c of state.courses) {
    const st = calculateAttendanceStats(getCourseRecords(c.id));
    lines.push(
      [c.name, c.code || '', st.present, st.late, st.absent, st.excused, st.totalMarked, st.percentage !== null ? `${st.percentage}%` : '—']
        .map(csvEscapeSafe)
        .join(',')
    );
  }
  const overall = calculateAttendanceStats(getAllRecordsList());
  lines.push(
    ['OVERALL', '', overall.present, overall.late, overall.absent, overall.excused, overall.totalMarked, overall.percentage !== null ? `${overall.percentage}%` : '—']
      .map(csvEscapeSafe)
      .join(',')
  );

  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `dictator-notes-personal-attendance-${getTodayDateInputValue()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  showToast('Exported personal 8-period attendance CSV.', 'success');
}

initPersonalAttendance();
