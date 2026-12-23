/**
 * Dictator Notes — My Notes Page & Shared Note Card Module
 * Supports search, category filter, favorites filter, sorting, grid/list toggle,
 * pagination, duplicate (including independent image copies), pin, favorite, and delete.
 */

import { supabase, STORAGE_BUCKETS } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import {
  copyNoteImageObject,
  getSignedUrlsBatch,
  removeStorageObjects,
  retryPendingStorageDeletes,
} from './storage.js';
import {
  confirmDialog,
  debounce,
  DEFAULT_CATEGORIES,
  escapeHtml,
  formatDate,
  formatErrorMessage,
  showToast,
  stripMarkdown,
} from './utils.js';
import { icon } from './icons.js';

const PAGE_SIZE = 12;

/**
 * Shared reusable helper to duplicate a note AND copy all attached storage objects.
 */
export async function duplicateNoteRecord(userId, noteId) {
  const { data: original, error: fetchErr } = await supabase
    .from('notes')
    .select('*')
    .eq('id', noteId)
    .eq('user_id', userId)
    .single();
  if (fetchErr) throw fetchErr;

  const { data: copiedNote, error: insertErr } = await supabase
    .from('notes')
    .insert({
      user_id: userId,
      title: `${original.title} (Copy)`.slice(0, 200),
      content: original.content,
      category: original.category,
      tags: original.tags || [],
      is_favorite: false,
      is_pinned: false,
    })
    .select('*')
    .single();
  if (insertErr) throw insertErr;

  // Fetch attached images and duplicate each storage object independently
  const { data: images } = await supabase
    .from('note_images')
    .select('storage_path, caption')
    .eq('note_id', noteId)
    .eq('user_id', userId);

  let copiedImages = 0;
  let failedImages = 0;
  for (const img of images || []) {
    try {
      const { newImageId, destPath } = await copyNoteImageObject(
        userId,
        copiedNote.id,
        img.storage_path
      );
      const { error: metaErr } = await supabase.from('note_images').insert({
        id: newImageId,
        user_id: userId,
        note_id: copiedNote.id,
        storage_path: destPath,
        caption: img.caption || '',
      });
      if (metaErr) throw metaErr;
      copiedImages += 1;
    } catch (err) {
      failedImages += 1;
      console.warn('Failed to copy image for duplicate note:', err.message);
    }
  }

  return { copiedNote, copiedImages, failedImages };
}

/**
 * Shared reusable helper to delete a note, unlink reminders (via FK),
 * remove image metadata, and clean up private storage files with retry option.
 */
export async function deleteNoteWithCleanup(userId, noteId) {
  const { data: images } = await supabase
    .from('note_images')
    .select('storage_path')
    .eq('note_id', noteId)
    .eq('user_id', userId);

  const storagePaths = (images || []).map((i) => i.storage_path).filter(Boolean);

  // Delete note record (cascades note_images rows and sets reminders.linked_note_id to NULL)
  const { error: delErr } = await supabase
    .from('notes')
    .delete()
    .eq('id', noteId)
    .eq('user_id', userId);
  if (delErr) throw delErr;

  // Clean up storage objects
  if (storagePaths.length > 0) {
    const cleanup = await removeStorageObjects(STORAGE_BUCKETS.NOTE_IMAGES, storagePaths);
    if (!cleanup.ok) {
      showToast(
        'Note deleted, but some attached image files could not be removed from storage.',
        'warning',
        {
          title: 'Storage cleanup needed',
          duration: 10000,
          actionLabel: 'Retry Cleanup',
          onAction: async () => {
            const retry = await retryPendingStorageDeletes();
            if (retry.ok) {
              showToast('Storage files cleaned up successfully.', 'success');
            } else {
              showToast('Some files still could not be deleted. Try again later.', 'error');
            }
          },
        }
      );
      return { storageWarning: true };
    }
  }
  return { storageWarning: false };
}

/**
 * Renders a reusable grid of note cards and wires all card action menus.
 */
export async function renderNotesCards({
  container,
  notes,
  userId,
  onMutated,
  listView = false,
}) {
  container.classList.toggle('list-view', listView);

  if (!notes || notes.length === 0) {
    return;
  }

  // Batch fetch first image per note
  const noteIds = notes.map((n) => n.id);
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

  container.innerHTML = notes
    .map((note) => {
      const path = firstImgByNote.get(note.id);
      const imgUrl = path ? signedUrls.get(path) : null;
      const preview = stripMarkdown(note.content).slice(0, 150);
      const tags = Array.isArray(note.tags) ? note.tags.slice(0, 4) : [];

      return `
        <article class="note-card ${note.is_pinned ? 'is-pinned' : ''}" data-note-id="${escapeHtml(note.id)}">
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
                <button type="button" class="btn-icon btn-icon-sm fav-btn ${note.is_favorite ? 'is-fav' : ''}" data-action="favorite" data-id="${escapeHtml(note.id)}" data-value="${note.is_favorite}" aria-label="${note.is_favorite ? 'Remove from favorites' : 'Add to favorites'}" title="${note.is_favorite ? 'Remove from favorites' : 'Add to favorites'}">
                  ${icon('star', 16)}
                </button>
              </div>
            </div>

            <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="note-card-preview" style="color:var(--text-secondary);">
              ${preview ? escapeHtml(preview) : 'No content yet — click to open editor.'}
            </a>

            ${
              tags.length > 0
                ? `<div class="note-tags">${tags.map((t) => `<span class="note-tag">#${escapeHtml(t)}</span>`).join('')}</div>`
                : ''
            }

            <div class="note-card-footer">
              <div class="note-card-meta-left">
                <span class="badge badge-primary">${escapeHtml(note.category)}</span>
                <span>${escapeHtml(formatDate(note.updated_at))}</span>
              </div>

              <div class="note-menu-wrap">
                <button type="button" class="btn-icon btn-icon-sm note-menu-trigger" aria-label="Note actions" aria-expanded="false">
                  ${icon('more', 17)}
                </button>
                <div class="dropdown-menu hidden note-action-menu">
                  <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="dropdown-item">${icon('externalLink', 15)}<span>Open</span></a>
                  <a href="note-editor.html?id=${encodeURIComponent(note.id)}" class="dropdown-item">${icon('edit', 15)}<span>Edit</span></a>
                  <button type="button" class="dropdown-item" data-action="duplicate" data-id="${escapeHtml(note.id)}">${icon('copy', 15)}<span>Duplicate</span></button>
                  <button type="button" class="dropdown-item" data-action="favorite" data-id="${escapeHtml(note.id)}" data-value="${note.is_favorite}">${icon('star', 15)}<span>${note.is_favorite ? 'Unfavorite' : 'Favorite'}</span></button>
                  <button type="button" class="dropdown-item" data-action="pin" data-id="${escapeHtml(note.id)}" data-value="${note.is_pinned}">${icon('pin', 15)}<span>${note.is_pinned ? 'Unpin' : 'Pin'}</span></button>
                  <div class="dropdown-divider"></div>
                  <button type="button" class="dropdown-item dropdown-item-danger" data-action="delete" data-id="${escapeHtml(note.id)}" data-title="${escapeHtml(note.title)}">${icon('trash', 15)}<span>Delete</span></button>
                </div>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  // Close open note menus helper
  const closeMenus = () => {
    container.querySelectorAll('.note-action-menu').forEach((m) => m.classList.add('hidden'));
    container.querySelectorAll('.note-menu-trigger').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  };

  container.querySelectorAll('.note-menu-trigger').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = btn.nextElementSibling;
      const wasHidden = menu.classList.contains('hidden');
      closeMenus();
      if (wasHidden) {
        menu.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  if (!window.__notesMenuClickBound) {
    window.__notesMenuClickBound = true;
    document.addEventListener('click', () => {
      document.querySelectorAll('.note-action-menu').forEach((m) => m.classList.add('hidden'));
      document.querySelectorAll('.note-menu-trigger').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    });
  }

  // Action buttons
  container.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      closeMenus();

      try {
        if (action === 'favorite') {
          const current = btn.dataset.value === 'true';
          const { error } = await supabase
            .from('notes')
            .update({ is_favorite: !current })
            .eq('id', id)
            .eq('user_id', userId);
          if (error) throw error;
          showToast(!current ? 'Added to favorites.' : 'Removed from favorites.', 'success');
          if (onMutated) await onMutated();
        } else if (action === 'pin') {
          const current = btn.dataset.value === 'true';
          const { error } = await supabase
            .from('notes')
            .update({ is_pinned: !current })
            .eq('id', id)
            .eq('user_id', userId);
          if (error) throw error;
          showToast(!current ? 'Note pinned to top.' : 'Note unpinned.', 'success');
          if (onMutated) await onMutated();
        } else if (action === 'duplicate') {
          showToast('Duplicating note...', 'info', { duration: 1800 });
          const { failedImages } = await duplicateNoteRecord(userId, id);
          if (failedImages > 0) {
            showToast(`Note duplicated, though ${failedImages} image(s) could not be copied.`, 'warning');
          } else {
            showToast('Note duplicated successfully.', 'success');
          }
          if (onMutated) await onMutated();
        } else if (action === 'delete') {
          const confirmed = await confirmDialog({
            title: 'Delete note?',
            message: `Delete "${btn.dataset.title}"? This will also remove any attached pictures and unlink related reminders.`,
            confirmText: 'Delete Note',
            danger: true,
          });
          if (!confirmed) return;
          const result = await deleteNoteWithCleanup(userId, id);
          if (!result.storageWarning) {
            showToast('Note deleted successfully.', 'success');
          }
          if (onMutated) await onMutated();
        }
      } catch (err) {
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });
}

/* ============================================================================
   My Notes Page Initialization (runs only on notes.html)
   ============================================================================ */
if (document.body.dataset.page === 'notes') {
  let auth = null;
  let state = {
    search: '',
    category: 'all',
    favoritesOnly: false,
    sort: 'updated_desc',
    view: localStorage.getItem('notespace-notes-view') || 'grid',
    page: 1,
  };

  async function initNotesPage() {
    auth = await requireAuth();
    if (!auth) return;

    await renderAppLayout({ activePage: 'notes', pageTitle: 'My Notes', auth });

    const searchInput = document.getElementById('notes-search');
    const categorySelect = document.getElementById('notes-category-filter');
    const sortSelect = document.getElementById('notes-sort');
    const favFilterBtn = document.getElementById('notes-fav-filter');
    const gridBtn = document.getElementById('view-grid-btn');
    const listBtn = document.getElementById('view-list-btn');

    const updateViewButtons = () => {
      gridBtn?.classList.toggle('active', state.view === 'grid');
      listBtn?.classList.toggle('active', state.view === 'list');
    };
    updateViewButtons();

    searchInput?.addEventListener(
      'input',
      debounce((e) => {
        state.search = e.target.value.trim();
        state.page = 1;
        loadNotes();
      }, 280)
    );

    categorySelect?.addEventListener('change', (e) => {
      state.category = e.target.value;
      state.page = 1;
      loadNotes();
    });

    sortSelect?.addEventListener('change', (e) => {
      state.sort = e.target.value;
      state.page = 1;
      loadNotes();
    });

    favFilterBtn?.addEventListener('click', () => {
      state.favoritesOnly = !state.favoritesOnly;
      favFilterBtn.classList.toggle('btn-primary', state.favoritesOnly);
      favFilterBtn.classList.toggle('btn-outline', !state.favoritesOnly);
      favFilterBtn.setAttribute('aria-pressed', String(state.favoritesOnly));
      state.page = 1;
      loadNotes();
    });

    gridBtn?.addEventListener('click', () => {
      state.view = 'grid';
      localStorage.setItem('notespace-notes-view', 'grid');
      updateViewButtons();
      document.getElementById('notes-container')?.classList.remove('list-view');
    });

    listBtn?.addEventListener('click', () => {
      state.view = 'list';
      localStorage.setItem('notespace-notes-view', 'list');
      updateViewButtons();
      document.getElementById('notes-container')?.classList.add('list-view');
    });

    await populateCategoryFilter();
    await loadNotes();
  }

  async function populateCategoryFilter() {
    const select = document.getElementById('notes-category-filter');
    if (!select) return;
    const { data } = await supabase
      .from('notes')
      .select('category')
      .eq('user_id', auth.user.id);

    const catSet = new Set(DEFAULT_CATEGORIES);
    for (const row of data || []) {
      if (row.category) catSet.add(row.category);
    }

    const options = Array.from(catSet)
      .sort((a, b) => a.localeCompare(b))
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join('');
    select.innerHTML = `<option value="all">All Categories</option>${options}`;
  }

  async function loadNotes() {
    const container = document.getElementById('notes-container');
    const paginationEl = document.getElementById('notes-pagination');
    const countLabel = document.getElementById('notes-count-label');

    container.innerHTML = `
      <div style="grid-column:1 / -1;display:flex;justify-content:center;padding:3rem;">
        <span class="spinner" aria-label="Loading notes"></span>
      </div>
    `;

    try {
      let query = supabase
        .from('notes')
        .select('id, title, content, category, tags, is_favorite, is_pinned, created_at, updated_at', {
          count: 'exact',
        })
        .eq('user_id', auth.user.id);

      if (state.category !== 'all') {
        query = query.eq('category', state.category);
      }
      if (state.favoritesOnly) {
        query = query.eq('is_favorite', true);
      }
      if (state.search) {
        const pattern = `%${state.search.replace(/[%_\\]/g, '\\$&')}%`;
        query = query.or(`title.ilike.${pattern},content.ilike.${pattern},category.ilike.${pattern}`);
      }

      // Always keep pinned notes first when sorting by updated/created
      if (state.sort === 'updated_desc') {
        query = query.order('is_pinned', { ascending: false }).order('updated_at', { ascending: false });
      } else if (state.sort === 'created_desc') {
        query = query.order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
      } else if (state.sort === 'created_asc') {
        query = query.order('created_at', { ascending: true });
      } else if (state.sort === 'title_asc') {
        query = query.order('title', { ascending: true });
      } else if (state.sort === 'title_desc') {
        query = query.order('title', { ascending: false });
      }

      const from = (state.page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const { data: notes, count, error } = await query.range(from, to);
      if (error) throw error;

      const total = count ?? 0;
      if (countLabel) countLabel.textContent = `${total} ${total === 1 ? 'note' : 'notes'}`;

      if (!notes || notes.length === 0) {
        container.classList.remove('list-view');
        container.innerHTML = `
          <div class="empty-state" style="grid-column:1 / -1;">
            <div class="empty-state-icon">${icon('notes', 28)}</div>
            <h3>${state.search || state.category !== 'all' || state.favoritesOnly ? 'No matching notes' : 'No notes yet'}</h3>
            <p>${state.search || state.category !== 'all' || state.favoritesOnly ? 'Try adjusting your search or filter settings.' : 'Create your first note with text formatting and pictures.'}</p>
            <a href="note-editor.html" class="btn btn-primary">${icon('plus', 17)} Create Note</a>
          </div>
        `;
        if (paginationEl) paginationEl.innerHTML = '';
        return;
      }

      await renderNotesCards({
        container,
        notes,
        userId: auth.user.id,
        listView: state.view === 'list',
        onMutated: async () => {
          await populateCategoryFilter();
          await loadNotes();
        },
      });

      // Render pagination
      const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (paginationEl) {
        if (totalPages <= 1) {
          paginationEl.innerHTML = '';
        } else {
          paginationEl.innerHTML = `
            <button type="button" class="btn btn-outline btn-sm" id="prev-page-btn" ${state.page <= 1 ? 'disabled' : ''}>Previous</button>
            <span style="font-size:0.88rem;color:var(--text-secondary);">Page ${state.page} of ${totalPages}</span>
            <button type="button" class="btn btn-outline btn-sm" id="next-page-btn" ${state.page >= totalPages ? 'disabled' : ''}>Next</button>
          `;
          document.getElementById('prev-page-btn')?.addEventListener('click', () => {
            if (state.page > 1) { state.page -= 1; loadNotes(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
          });
          document.getElementById('next-page-btn')?.addEventListener('click', () => {
            if (state.page < totalPages) { state.page += 1; loadNotes(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
          });
        }
      }
    } catch (err) {
      container.innerHTML = `
        <div class="alert alert-error" style="grid-column:1 / -1;">
          ${icon('alertCircle', 19)}
          <div>Failed to load notes: ${escapeHtml(formatErrorMessage(err))}</div>
        </div>
      `;
    }
  }

  initNotesPage();
}
