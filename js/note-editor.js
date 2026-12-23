/**
 * Dictator Notes — Dedicated Note Editor Controller
 * Create & Edit notes, safe Markdown formatting & preview, custom categories,
 * tags, favorite/pin toggles, and multi-picture private Supabase Storage uploads.
 */

import { supabase, STORAGE_BUCKETS, UPLOAD_LIMITS } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import { deleteNoteWithCleanup, duplicateNoteRecord } from './notes.js';
import {
  getSignedUrl,
  removeStorageObjects,
  uploadNoteImage,
  validateImageFile,
} from './storage.js';
import {
  confirmDialog,
  DEFAULT_CATEGORIES,
  escapeHtml,
  formatDateTime,
  formatErrorMessage,
  openImageLightbox,
  renderMarkdownSafe,
  setButtonLoading,
  showToast,
} from './utils.js';
import { icon } from './icons.js';

let auth = null;
let currentNoteId = null;
let isFavorite = false;
let isPinned = false;
let isPreviewMode = false;
let isDirty = false;
let uploadedImages = []; // Existing DB images: { id, storage_path, caption, signedUrl }
let pendingFiles = [];   // Files picked before note is first saved: { tempId, file, previewUrl, caption }

async function initEditor() {
  auth = await requireAuth();
  if (!auth) return;

  const params = new URLSearchParams(window.location.search);
  currentNoteId = params.get('id');

  await renderAppLayout({
    activePage: 'notes',
    pageTitle: currentNoteId ? 'Edit Note' : 'Create Note',
    auth,
  });

  populateCategorySelect();
  wireFormattingToolbar();
  wireMetaToggles();
  wireImageUpload();
  wireActions();

  if (currentNoteId) {
    await loadExistingNote(currentNoteId);
  } else {
    document.getElementById('delete-note-btn')?.classList.add('hidden');
    document.getElementById('duplicate-note-btn')?.classList.add('hidden');
    renderImagesGallery();
  }

  // Warn user on accidental navigation when unsaved edits exist
  window.addEventListener('beforeunload', (e) => {
    if (isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function populateCategorySelect(selected = 'Study') {
  const select = document.getElementById('note-category');
  const customWrap = document.getElementById('custom-category-wrap');
  const customInput = document.getElementById('note-custom-category');

  const opts = [...DEFAULT_CATEGORIES, '__custom__']
    .map((c) =>
      c === '__custom__'
        ? '<option value="__custom__">+ Custom category...</option>'
        : `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`
    )
    .join('');
  select.innerHTML = opts;

  if (DEFAULT_CATEGORIES.includes(selected)) {
    select.value = selected;
    customWrap.classList.add('hidden');
  } else {
    select.value = '__custom__';
    customWrap.classList.remove('hidden');
    customInput.value = selected;
  }

  select.addEventListener('change', () => {
    const isCustom = select.value === '__custom__';
    customWrap.classList.toggle('hidden', !isCustom);
    if (isCustom) customInput.focus();
    isDirty = true;
  });
}

function getSelectedCategory() {
  const select = document.getElementById('note-category');
  if (select.value === '__custom__') {
    return document.getElementById('note-custom-category').value.trim() || 'Other';
  }
  return select.value || 'Other';
}

function wireFormattingToolbar() {
  const textarea = document.getElementById('note-content');
  const preview = document.getElementById('note-preview');
  const previewBtn = document.getElementById('toggle-preview-btn');

  const wrapSelection = (before, after, placeholder = 'text') => {
    textarea.focus();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.slice(start, end) || placeholder;
    const replacement = `${before}${selected}${after}`;
    textarea.setRangeText(replacement, start, end, 'select');
    isDirty = true;
  };

  const prefixLine = (prefix) => {
    textarea.focus();
    const start = textarea.selectionStart;
    const lineStart = textarea.value.lastIndexOf('\n', start - 1) + 1;
    textarea.setRangeText(prefix, lineStart, lineStart, 'end');
    isDirty = true;
  };

  document.querySelectorAll('[data-md]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isPreviewMode) togglePreview(false);
      const action = btn.dataset.md;
      if (action === 'bold') wrapSelection('**', '**', 'bold text');
      else if (action === 'italic') wrapSelection('*', '*', 'italic text');
      else if (action === 'heading') prefixLine('## ');
      else if (action === 'bullet') prefixLine('- ');
      else if (action === 'number') prefixLine('1. ');
      else if (action === 'checklist') prefixLine('- [ ] ');
    });
  });

  const togglePreview = (show) => {
    isPreviewMode = show;
    previewBtn.classList.toggle('active', show);
    if (show) {
      preview.innerHTML = renderMarkdownSafe(textarea.value);
      textarea.classList.add('hidden');
      preview.classList.remove('hidden');
      previewBtn.innerHTML = `${icon('edit', 15)} Edit`;
    } else {
      preview.classList.add('hidden');
      textarea.classList.remove('hidden');
      previewBtn.innerHTML = `${icon('eye', 15)} Preview`;
      textarea.focus();
    }
  };

  previewBtn?.addEventListener('click', () => togglePreview(!isPreviewMode));

  document.getElementById('note-title')?.addEventListener('input', () => (isDirty = true));
  textarea?.addEventListener('input', () => (isDirty = true));
  document.getElementById('note-tags')?.addEventListener('input', () => (isDirty = true));
  document.getElementById('note-custom-category')?.addEventListener('input', () => (isDirty = true));
}

function wireMetaToggles() {
  const favBtn = document.getElementById('toggle-favorite-btn');
  const pinBtn = document.getElementById('toggle-pin-btn');

  window.__syncEditorMetaButtons = () => {
    favBtn.classList.toggle('active', isFavorite);
    favBtn.classList.toggle('is-fav', isFavorite);
    favBtn.setAttribute('aria-pressed', String(isFavorite));
    favBtn.innerHTML = `${icon('star', 16)} ${isFavorite ? 'Favorited' : 'Favorite'}`;

    pinBtn.classList.toggle('active', isPinned);
    pinBtn.setAttribute('aria-pressed', String(isPinned));
    pinBtn.innerHTML = `${icon('pin', 16)} ${isPinned ? 'Pinned' : 'Pin Note'}`;
  };

  favBtn?.addEventListener('click', () => {
    isFavorite = !isFavorite;
    isDirty = true;
    window.__syncEditorMetaButtons();
  });

  pinBtn?.addEventListener('click', () => {
    isPinned = !isPinned;
    isDirty = true;
    window.__syncEditorMetaButtons();
  });

  window.__syncEditorMetaButtons();
}

function wireImageUpload() {
  const dropzone = document.getElementById('image-dropzone');
  const fileInput = document.getElementById('note-image-input');

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const validFiles = [];
    for (const file of files) {
      const check = validateImageFile(file, UPLOAD_LIMITS.NOTE_IMAGE_MAX_BYTES);
      if (!check.valid) {
        showToast(check.error, 'error', { title: 'Invalid image' });
      } else {
        validFiles.push(file);
      }
    }
    if (validFiles.length === 0) return;

    // If note already exists, upload directly to Supabase Storage right away
    if (currentNoteId) {
      await uploadFilesToExistingNote(validFiles);
    } else {
      // Queue locally until note is saved (we show instant previews!)
      for (const file of validFiles) {
        const previewUrl = URL.createObjectURL(file);
        pendingFiles.push({
          tempId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file,
          previewUrl,
          caption: '',
        });
      }
      isDirty = true;
      renderImagesGallery();
      showToast(
        `${validFiles.length} image(s) staged. Click Save Note to upload securely.`,
        'info'
      );
    }
    fileInput.value = '';
  };

  dropzone?.addEventListener('click', () => fileInput.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput?.addEventListener('change', (e) => handleFiles(e.target.files));

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('is-dragover');
  });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    handleFiles(e.dataTransfer?.files);
  });
}

async function uploadFilesToExistingNote(files) {
  const statusEl = document.getElementById('image-upload-status');
  statusEl.classList.remove('hidden');
  statusEl.innerHTML = `<span class="spinner spinner-sm"></span> Uploading ${files.length} image(s)...`;

  let successCount = 0;
  for (const file of files) {
    try {
      const { imageId, storagePath } = await uploadNoteImage(auth.user.id, currentNoteId, file);
      const { data: meta, error: metaErr } = await supabase
        .from('note_images')
        .insert({
          id: imageId,
          user_id: auth.user.id,
          note_id: currentNoteId,
          storage_path: storagePath,
          caption: '',
        })
        .select('id, storage_path, caption, created_at')
        .single();

      if (metaErr) {
        // Attempt rollback of orphan storage object
        await removeStorageObjects(STORAGE_BUCKETS.NOTE_IMAGES, [storagePath]);
        throw metaErr;
      }

      const signedUrl = await getSignedUrl(STORAGE_BUCKETS.NOTE_IMAGES, storagePath);
      uploadedImages.push({ ...meta, signedUrl });
      successCount += 1;
    } catch (err) {
      showToast(formatErrorMessage(err, `Failed to upload ${file.name}.`), 'error');
    }
  }

  statusEl.classList.add('hidden');
  renderImagesGallery();
  if (successCount > 0) {
    showToast(`${successCount} image(s) uploaded successfully.`, 'success');
  }
}

function renderImagesGallery() {
  const grid = document.getElementById('note-images-grid');
  if (!grid) return;

  const cards = [];

  for (const img of uploadedImages) {
    cards.push(`
      <div class="image-preview-card" data-db-id="${escapeHtml(img.id)}">
        <div class="image-preview-media">
          ${
            img.signedUrl
              ? `<img src="${escapeHtml(img.signedUrl)}" alt="${escapeHtml(img.caption || 'Attached note image')}" data-lightbox-url="${escapeHtml(img.signedUrl)}" data-lightbox-caption="${escapeHtml(img.caption || '')}" loading="lazy" />`
              : `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:0.78rem;">Unavailable</div>`
          }
          <button type="button" class="image-remove-btn" data-remove-db="${escapeHtml(img.id)}" aria-label="Remove image">${icon('x', 14)}</button>
        </div>
        <input type="text" class="image-caption-input" data-caption-db="${escapeHtml(img.id)}" value="${escapeHtml(img.caption || '')}" placeholder="Add optional caption..." maxlength="300" />
      </div>
    `);
  }

  for (const item of pendingFiles) {
    cards.push(`
      <div class="image-preview-card" data-temp-id="${escapeHtml(item.tempId)}">
        <div class="image-preview-media">
          <img src="${escapeHtml(item.previewUrl)}" alt="Pending image upload preview" data-lightbox-url="${escapeHtml(item.previewUrl)}" data-lightbox-caption="${escapeHtml(item.caption || item.file.name)}" />
          <button type="button" class="image-remove-btn" data-remove-temp="${escapeHtml(item.tempId)}" aria-label="Remove staged image">${icon('x', 14)}</button>
        </div>
        <input type="text" class="image-caption-input" data-caption-temp="${escapeHtml(item.tempId)}" value="${escapeHtml(item.caption || '')}" placeholder="Add optional caption..." maxlength="300" />
      </div>
    `);
  }

  if (cards.length === 0) {
    grid.innerHTML = `<p style="color:var(--text-secondary);font-size:0.84rem;grid-column:1 / -1;">No pictures attached yet.</p>`;
    return;
  }

  grid.innerHTML = cards.join('');

  // Wire lightbox previews
  grid.querySelectorAll('[data-lightbox-url]').forEach((imgEl) => {
    imgEl.addEventListener('click', () => {
      openImageLightbox(imgEl.dataset.lightboxUrl, imgEl.dataset.lightboxCaption);
    });
  });

  // Wire caption updates for existing DB images
  grid.querySelectorAll('[data-caption-db]').forEach((input) => {
    input.addEventListener('input', () => {
      const target = uploadedImages.find((i) => i.id === input.dataset.captionDb);
      if (target) {
        target.caption = input.value;
        target._captionDirty = true;
        isDirty = true;
      }
    });
  });

  // Wire caption updates for staged images
  grid.querySelectorAll('[data-caption-temp]').forEach((input) => {
    input.addEventListener('input', () => {
      const target = pendingFiles.find((i) => i.tempId === input.dataset.captionTemp);
      if (target) target.caption = input.value;
    });
  });

  // Wire remove existing DB image
  grid.querySelectorAll('[data-remove-db]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const imgId = btn.dataset.removeDb;
      const target = uploadedImages.find((i) => i.id === imgId);
      if (!target) return;

      const confirmed = await confirmDialog({
        title: 'Remove image?',
        message: 'This image will be permanently deleted from this note and private storage.',
        confirmText: 'Remove',
        danger: true,
      });
      if (!confirmed) return;

      try {
        const { error } = await supabase
          .from('note_images')
          .delete()
          .eq('id', imgId)
          .eq('user_id', auth.user.id);
        if (error) throw error;

        const cleanup = await removeStorageObjects(STORAGE_BUCKETS.NOTE_IMAGES, [target.storage_path]);
        uploadedImages = uploadedImages.filter((i) => i.id !== imgId);
        renderImagesGallery();

        if (!cleanup.ok) {
          showToast('Image removed from note, but storage cleanup will need retry.', 'warning');
        } else {
          showToast('Image removed.', 'success');
        }
      } catch (err) {
        showToast(formatErrorMessage(err), 'error');
      }
    });
  });

  // Wire remove staged image
  grid.querySelectorAll('[data-remove-temp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tempId = btn.dataset.removeTemp;
      const found = pendingFiles.find((i) => i.tempId === tempId);
      if (found) URL.revokeObjectURL(found.previewUrl);
      pendingFiles = pendingFiles.filter((i) => i.tempId !== tempId);
      renderImagesGallery();
    });
  });
}

async function loadExistingNote(noteId) {
  try {
    const [noteRes, imgsRes] = await Promise.all([
      supabase
        .from('notes')
        .select('*')
        .eq('id', noteId)
        .eq('user_id', auth.user.id)
        .maybeSingle(),
      supabase
        .from('note_images')
        .select('id, storage_path, caption, created_at')
        .eq('note_id', noteId)
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: true }),
    ]);

    if (noteRes.error) throw noteRes.error;
    if (!noteRes.data) {
      showToast('Note not found or you do not have access to it.', 'error');
      setTimeout(() => window.location.replace('notes.html'), 1200);
      return;
    }

    const note = noteRes.data;
    document.getElementById('note-title').value = note.title;
    document.getElementById('note-content').value = note.content || '';
    document.getElementById('note-tags').value = (note.tags || []).join(', ');
    populateCategorySelect(note.category || 'Other');

    isFavorite = !!note.is_favorite;
    isPinned = !!note.is_pinned;
    window.__syncEditorMetaButtons();

    const metaTimestamp = document.getElementById('note-timestamps');
    if (metaTimestamp) {
      metaTimestamp.textContent = `Created ${formatDateTime(note.created_at)} · Updated ${formatDateTime(note.updated_at)}`;
    }

    // Load signed URLs for attached images
    uploadedImages = [];
    for (const img of imgsRes.data || []) {
      const signedUrl = await getSignedUrl(STORAGE_BUCKETS.NOTE_IMAGES, img.storage_path);
      uploadedImages.push({ ...img, signedUrl });
    }
    renderImagesGallery();
    isDirty = false;
  } catch (err) {
    showToast(formatErrorMessage(err, 'Failed to load note.'), 'error');
  }
}

function wireActions() {
  const saveBtn = document.getElementById('save-note-btn');
  const dupBtn = document.getElementById('duplicate-note-btn');
  const delBtn = document.getElementById('delete-note-btn');

  saveBtn?.addEventListener('click', saveNote);

  dupBtn?.addEventListener('click', async () => {
    if (!currentNoteId) return;
    setButtonLoading(dupBtn, true, 'Copying...');
    try {
      const { copiedNote } = await duplicateNoteRecord(auth.user.id, currentNoteId);
      isDirty = false;
      showToast('Note duplicated! Opening copy...', 'success');
      window.location.href = `note-editor.html?id=${encodeURIComponent(copiedNote.id)}`;
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
    } finally {
      setButtonLoading(dupBtn, false);
    }
  });

  delBtn?.addEventListener('click', async () => {
    if (!currentNoteId) return;
    const title = document.getElementById('note-title').value.trim() || 'this note';
    const confirmed = await confirmDialog({
      title: 'Delete note?',
      message: `Are you sure you want to permanently delete "${title}" and its attached pictures?`,
      confirmText: 'Delete Note',
      danger: true,
    });
    if (!confirmed) return;

    setButtonLoading(delBtn, true, 'Deleting...');
    try {
      await deleteNoteWithCleanup(auth.user.id, currentNoteId);
      isDirty = false;
      showToast('Note deleted successfully.', 'success');
      window.location.replace('notes.html');
    } catch (err) {
      showToast(formatErrorMessage(err), 'error');
      setButtonLoading(delBtn, false);
    }
  });
}

async function saveNote() {
  const saveBtn = document.getElementById('save-note-btn');
  const titleInput = document.getElementById('note-title');
  const errorBox = document.getElementById('editor-error-alert');
  errorBox.classList.add('hidden');

  const title = titleInput.value.trim();
  const content = document.getElementById('note-content').value;
  const category = getSelectedCategory();
  const rawTags = document.getElementById('note-tags').value;
  const tags = Array.from(
    new Set(
      rawTags
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean)
    )
  ).slice(0, 12);

  if (!title) {
    errorBox.innerHTML = `${icon('alertCircle', 19)}<div>Please enter a note title before saving.</div>`;
    errorBox.classList.remove('hidden');
    titleInput.focus();
    return;
  }

  setButtonLoading(saveBtn, true, 'Saving...');
  try {
    if (currentNoteId) {
      const { data: updated, error } = await supabase
        .from('notes')
        .update({
          title,
          content,
          category,
          tags,
          is_favorite: isFavorite,
          is_pinned: isPinned,
        })
        .eq('id', currentNoteId)
        .eq('user_id', auth.user.id)
        .select('created_at, updated_at')
        .single();
      if (error) throw error;

      // Persist edited captions for existing images
      const dirtyImages = uploadedImages.filter((i) => i._captionDirty);
      for (const img of dirtyImages) {
        await supabase
          .from('note_images')
          .update({ caption: (img.caption || '').trim() })
          .eq('id', img.id)
          .eq('user_id', auth.user.id);
        img._captionDirty = false;
      }

      document.getElementById('note-timestamps').textContent =
        `Created ${formatDateTime(updated.created_at)} · Updated ${formatDateTime(updated.updated_at)}`;
      isDirty = false;
      showToast('Note saved successfully.', 'success');
    } else {
      const { data: created, error } = await supabase
        .from('notes')
        .insert({
          user_id: auth.user.id,
          title,
          content,
          category,
          tags,
          is_favorite: isFavorite,
          is_pinned: isPinned,
        })
        .select('*')
        .single();
      if (error) throw error;

      currentNoteId = created.id;

      // Upload any staged images now that we have a note ID
      if (pendingFiles.length > 0) {
        const statusEl = document.getElementById('image-upload-status');
        statusEl.classList.remove('hidden');
        statusEl.innerHTML = `<span class="spinner spinner-sm"></span> Uploading ${pendingFiles.length} image(s)...`;

        const failedStaged = [];
        for (const item of pendingFiles) {
          try {
            const { imageId, storagePath } = await uploadNoteImage(
              auth.user.id,
              currentNoteId,
              item.file
            );
            const { data: meta, error: metaErr } = await supabase
              .from('note_images')
              .insert({
                id: imageId,
                user_id: auth.user.id,
                note_id: currentNoteId,
                storage_path: storagePath,
                caption: (item.caption || '').trim(),
              })
              .select('id, storage_path, caption, created_at')
              .single();
            if (metaErr) {
              await removeStorageObjects(STORAGE_BUCKETS.NOTE_IMAGES, [storagePath]);
              throw metaErr;
            }
            const signedUrl = await getSignedUrl(STORAGE_BUCKETS.NOTE_IMAGES, storagePath);
            uploadedImages.push({ ...meta, signedUrl });
            URL.revokeObjectURL(item.previewUrl);
          } catch (uploadErr) {
            failedStaged.push(item);
            showToast(formatErrorMessage(uploadErr, `Failed to upload ${item.file.name}.`), 'error');
          }
        }
        pendingFiles = failedStaged;
        statusEl.classList.add('hidden');
        renderImagesGallery();
      }

      // Switch URL cleanly to edit mode without reloading page
      const newUrl = `note-editor.html?id=${encodeURIComponent(currentNoteId)}`;
      window.history.replaceState({}, '', newUrl);
      document.getElementById('delete-note-btn')?.classList.remove('hidden');
      document.getElementById('duplicate-note-btn')?.classList.remove('hidden');
      const headerTitle = document.querySelector('.header-page-title');
      if (headerTitle) headerTitle.textContent = 'Edit Note';
      document.getElementById('note-timestamps').textContent =
        `Created ${formatDateTime(created.created_at)} · Updated ${formatDateTime(created.updated_at)}`;

      isDirty = false;
      showToast('Note saved successfully.', 'success');
    }
  } catch (err) {
    // Preserve all user input on error
    errorBox.innerHTML = `${icon('alertCircle', 19)}<div>Unable to save changes: ${escapeHtml(formatErrorMessage(err))}</div>`;
    errorBox.classList.remove('hidden');
    showToast('Unable to save changes.', 'error');
  } finally {
    setButtonLoading(saveBtn, false);
  }
}

initEditor();
