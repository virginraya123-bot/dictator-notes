/**
 * Dictator Notes — Debounced Global Search
 * Searches across the authenticated user's notes (title, content, category, tags)
 * and reminders (title). Clearly distinguishes Note vs Reminder results.
 */

import { supabase } from './supabase-config.js';
import { debounce, escapeHtml, formatDate, stripMarkdown } from './utils.js';
import { icon } from './icons.js';

export function initGlobalSearch(userId) {
  const input = document.getElementById('global-search-input');
  const resultsBox = document.getElementById('global-search-results');
  if (!input || !resultsBox || !supabase || !userId) return;

  let activeRequestId = 0;

  const hideResults = () => {
    resultsBox.classList.add('hidden');
  };

  const renderResults = (notes, reminders, query) => {
    if (notes.length === 0 && reminders.length === 0) {
      resultsBox.innerHTML = `
        <div style="padding:1.25rem;text-align:center;color:var(--text-secondary);font-size:0.88rem;">
          No results found for "<strong>${escapeHtml(query)}</strong>".
        </div>
      `;
      resultsBox.classList.remove('hidden');
      return;
    }

    const items = [];

    for (const note of notes) {
      const preview = stripMarkdown(note.content).slice(0, 70);
      items.push(`
        <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="search-result-item">
          <div class="search-result-icon is-note">${icon('notes', 16)}</div>
          <div class="search-result-meta">
            <div class="search-result-title">${escapeHtml(note.title)}</div>
            <div class="search-result-sub">
              <span class="badge badge-primary" style="padding:0.05rem 0.45rem;font-size:0.68rem;">Note</span>
              ${escapeHtml(note.category)}${preview ? ` · ${escapeHtml(preview)}` : ''}
            </div>
          </div>
        </a>
      `);
    }

    for (const rem of reminders) {
      items.push(`
        <a href="reminders.html?focus=${encodeURIComponent(rem.id)}" class="search-result-item">
          <div class="search-result-icon is-reminder">${icon('bell', 16)}</div>
          <div class="search-result-meta">
            <div class="search-result-title">${escapeHtml(rem.title)}</div>
            <div class="search-result-sub">
              <span class="badge badge-warning" style="padding:0.05rem 0.45rem;font-size:0.68rem;">Reminder</span>
              Due ${escapeHtml(formatDate(rem.due_at))}${rem.is_completed ? ' · Completed' : ''}
            </div>
          </div>
        </a>
      `);
    }

    resultsBox.innerHTML = items.join('');
    resultsBox.classList.remove('hidden');
  };

  const performSearch = debounce(async (rawQuery) => {
    const query = rawQuery.trim();
    if (query.length < 2) {
      hideResults();
      return;
    }

    const reqId = ++activeRequestId;
    resultsBox.innerHTML = `
      <div style="padding:1rem;display:flex;align-items:center;justify-content:center;gap:0.5rem;color:var(--text-secondary);font-size:0.86rem;">
        <span class="spinner spinner-sm"></span> Searching...
      </div>
    `;
    resultsBox.classList.remove('hidden');

    try {
      // Escape LIKE wildcards safely
      const escapedPattern = `%${query.replace(/[%_\\]/g, '\\$&')}%`;
      const [notesRes, remindersRes] = await Promise.all([
        supabase
          .from('notes')
          .select('id, title, content, category, tags, updated_at')
          .eq('user_id', userId)
          .or(
            `title.ilike.${escapedPattern},content.ilike.${escapedPattern},category.ilike.${escapedPattern}`
          )
          .order('updated_at', { ascending: false })
          .limit(8),
        supabase
          .from('reminders')
          .select('id, title, due_at, priority, is_completed')
          .eq('user_id', userId)
          .ilike('title', escapedPattern)
          .order('due_at', { ascending: true })
          .limit(6),
      ]);

      // Also match tags locally (PostgREST array contains is exact-match only)
      let matchedNotes = notesRes.data || [];
      if (matchedNotes.length < 8) {
        const lowerQ = query.toLowerCase();
        const { data: tagCandidates } = await supabase
          .from('notes')
          .select('id, title, content, category, tags, updated_at')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(100);
        if (tagCandidates) {
          const seen = new Set(matchedNotes.map((n) => n.id));
          for (const n of tagCandidates) {
            if (seen.has(n.id)) continue;
            if (Array.isArray(n.tags) && n.tags.some((t) => String(t).toLowerCase().includes(lowerQ))) {
              matchedNotes.push(n);
              seen.add(n.id);
              if (matchedNotes.length >= 8) break;
            }
          }
        }
      }

      if (reqId !== activeRequestId) return;
      renderResults(matchedNotes, remindersRes.data || [], query);
    } catch (err) {
      if (reqId !== activeRequestId) return;
      resultsBox.innerHTML = `
        <div style="padding:1rem;text-align:center;color:var(--danger);font-size:0.86rem;">
          Search failed. Please try again.
        </div>
      `;
    }
  }, 280);

  input.addEventListener('input', (e) => {
    performSearch(e.target.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideResults();
      input.blur();
    }
  });

  input.addEventListener('focus', () => {
    if (input.value.trim().length >= 2 && resultsBox.innerHTML.trim()) {
      resultsBox.classList.remove('hidden');
    }
  });

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !resultsBox.contains(e.target)) {
      hideResults();
    }
  });
}
