/**
 * Dictator Notes — Favorites Page Controller
 * Displays only notes marked as favorites with search & category filtering.
 */

import { supabase } from './supabase-config.js';
import { requireAuth } from './auth-guard.js';
import { renderAppLayout } from './layout.js';
import { renderNotesCards } from './notes.js';
import { debounce, DEFAULT_CATEGORIES, escapeHtml, formatErrorMessage } from './utils.js';
import { icon } from './icons.js';

let auth = null;
let searchQuery = '';
let selectedCategory = 'all';

async function initFavorites() {
  auth = await requireAuth();
  if (!auth) return;

  await renderAppLayout({ activePage: 'favorites', pageTitle: 'Favorites', auth });

  const searchInput = document.getElementById('fav-search');
  const categorySelect = document.getElementById('fav-category-filter');

  searchInput?.addEventListener(
    'input',
    debounce((e) => {
      searchQuery = e.target.value.trim();
      loadFavorites();
    }, 260)
  );

  categorySelect?.addEventListener('change', (e) => {
    selectedCategory = e.target.value;
    loadFavorites();
  });

  await populateCategories();
  await loadFavorites();
}

async function populateCategories() {
  const select = document.getElementById('fav-category-filter');
  if (!select) return;

  const { data } = await supabase
    .from('notes')
    .select('category')
    .eq('user_id', auth.user.id)
    .eq('is_favorite', true);

  const cats = new Set(DEFAULT_CATEGORIES);
  for (const row of data || []) {
    if (row.category) cats.add(row.category);
  }

  select.innerHTML =
    '<option value="all">All Categories</option>' +
    Array.from(cats)
      .sort((a, b) => a.localeCompare(b))
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join('');
}

async function loadFavorites() {
  const container = document.getElementById('favorites-container');
  container.innerHTML = `
    <div style="grid-column:1 / -1;display:flex;justify-content:center;padding:3rem;">
      <span class="spinner" aria-label="Loading favorite notes"></span>
    </div>
  `;

  try {
    let query = supabase
      .from('notes')
      .select('id, title, content, category, tags, is_favorite, is_pinned, updated_at')
      .eq('user_id', auth.user.id)
      .eq('is_favorite', true)
      .order('is_pinned', { ascending: false })
      .order('updated_at', { ascending: false });

    if (selectedCategory !== 'all') {
      query = query.eq('category', selectedCategory);
    }
    if (searchQuery) {
      const pattern = `%${searchQuery.replace(/[%_\\]/g, '\\$&')}%`;
      query = query.or(`title.ilike.${pattern},content.ilike.${pattern},category.ilike.${pattern}`);
    }

    const { data: notes, error } = await query;
    if (error) throw error;

    if (!notes || notes.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <div class="empty-state-icon">${icon('star', 28)}</div>
          <h3>No favorite notes yet</h3>
          <p>Mark a note as a favorite to see it here.</p>
          <a href="notes.html" class="btn btn-primary btn-sm">Browse My Notes</a>
        </div>
      `;
      return;
    }

    await renderNotesCards({
      container,
      notes,
      userId: auth.user.id,
      onMutated: async () => {
        await populateCategories();
        await loadFavorites();
      },
    });
  } catch (err) {
    container.innerHTML = `
      <div class="alert alert-error" style="grid-column:1 / -1;">
        ${icon('alertCircle', 19)}
        <div>Failed to load favorites: ${escapeHtml(formatErrorMessage(err))}</div>
      </div>
    `;
  }
}

initFavorites();
