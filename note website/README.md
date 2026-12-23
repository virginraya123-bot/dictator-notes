# Dictator Notes — Note-Taking, Attendance & Reminder Website

Dictator Notes is a responsive, beginner-friendly productivity web application built with **HTML5, CSS3, Vanilla JavaScript (ES6+ Modules), and Supabase** (PostgreSQL, Authentication, Storage, and Row Level Security).

It requires **no frontend frameworks** (no React/Vue/Angular/Next.js) and **no custom backend server**.

---

## Features

- **Authentication & Security**
  - Register, Login, Logout, Forgot Password, and Reset Password recovery flow.
  - Persistent sessions, protected private pages (`auth-guard.js`), and email confirmation handling.
  - Full PostgreSQL Row Level Security (RLS) so every user can access only their own data.
  - Composite foreign keys prevent cross-user references between notes, images, groups, participants, attendance records, and reminders.
- **Dashboard**
  - Real-time statistics from Supabase (Total Notes, Today's Attendance, Upcoming Reminders, Favorite Notes).
  - Recent notes with private signed image previews, quick-complete reminders, and attendance overview chart with group selector.
  - Optional one-click **Load Sample Data** feature for easy project demos.
- **Notes Management & Private Picture Uploads**
  - Safe Markdown-style editor with formatting toolbar (Bold, Italic, Headings, Bullet list, Numbered list, Checklist) and XSS-safe live preview.
  - Categories (including custom categories), tags, Pin, Favorite, Duplicate (copies storage objects independently), and Delete with storage cleanup & retry.
  - Drag-and-drop multi-image upload (JPG, JPEG, PNG, WebP up to 5 MB each) into a private Supabase Storage bucket with signed URLs and captions.
  - Search, category filter, favorites filter, sorting, grid/list view toggle, and pagination.
- **Favorites**
  - Dedicated view for starred notes with search and category filter.
- **Attendance Management**
  - Create, edit, and delete attendance groups/classes.
  - Add, edit, remove, and search participants (prevents duplicate roll numbers per group).
  - Mark attendance (`Present`, `Absent`, `Late`, `Excused`) with quick actions (`Mark All Present`, `Mark All Absent`) and comments.
  - Consistent formula: `Attendance Percentage = ((Present + Late) / Total Marked) × 100`.
  - History filter, record editing, daily/monthly/group/participant summaries, and **formula-safe CSV export**.
- **Reminders & Notifications**
  - Organized into mutually exclusive sections: **Overdue**, **Due Today**, **Upcoming**, and **Completed**.
  - Priority badges (Low, Medium, High), optional linked note, completion toggle (automatically resets notification state if rescheduled/reopened).
  - In-app toast alerts & notification bell while the app is open, plus optional opt-in browser notifications.
- **Global Search**
  - Debounced search across note titles, content, categories, tags, and reminder titles.
- **Settings & Dark Mode**
  - Update profile name and private avatar image (max 2 MB).
  - Light/Dark mode saved locally and synced to `user_preferences`.
  - Notification preferences and password reset / logout controls.

---

## Project Structure

```text
Dictator Notes/
├── index.html
├── login.html
├── register.html
├── forgot-password.html
├── reset-password.html
├── dashboard.html
├── notes.html
├── note-editor.html
├── favorites.html
├── attendance.html
├── reminders.html
├── settings.html
├── css/
│   ├── style.css
│   ├── auth.css
│   ├── dashboard.css
│   ├── notes.css
│   ├── attendance.css
│   ├── reminders.css
│   ├── responsive.css
│   └── dark-mode.css
├── js/
│   ├── supabase-config.js
│   ├── icons.js
│   ├── utils.js
│   ├── storage.js
│   ├── auth.js
│   ├── auth-guard.js
│   ├── notifications.js
│   ├── search.js
│   ├── layout.js
│   ├── sample-data.js
│   ├── dashboard.js
│   ├── notes.js
│   ├── note-editor.js
│   ├── favorites.js
│   ├── attendance.js
│   ├── reminders.js
│   └── settings.js
├── assets/
│   ├── icons/logo.svg
│   └── images/favicon.svg
├── supabase/
│   └── schema.sql
├── .gitignore
└── README.md
```

---

## Step-by-Step Setup

### Step 1 — Create a Supabase Project

1. Go to [supabase.com](https://supabase.com) and sign in or create a free account.
2. Click **New Project**, choose a name (e.g. `notespace`), database password, and region.
3. Once ready, go to **Project Settings → API** and copy:
   - **Project URL** (e.g. `https://xyzcompany.supabase.co`)
   - **Publishable / anon public key** (do **NOT** copy the `service_role` key!)

### Step 2 — Configure Database & Storage

1. Open the **SQL Editor** in your Supabase Dashboard.
2. Create a new query and paste the entire contents of `supabase/schema.sql`.
3. Click **Run**.
4. Verify:
   - **Table Editor**: `profiles`, `user_preferences`, `notes`, `note_images`, `attendance_groups`, `participants`, `attendance_records`, `reminders` exist with **RLS enabled**.
   - **Storage**: Private buckets `note-images` (5 MB limit) and `avatars` (2 MB limit) exist with owner-only policies.

### Step 3 — Configure Authentication & Redirect URLs

1. Go to **Authentication → Providers → Email** and confirm Email/Password is enabled.
2. Choose whether to enable **Confirm email** (Dictator Notes handles both confirmed and immediate-session flows).
3. Go to **Authentication → URL Configuration**:
   - **Site URL**: Your local or deployed origin (e.g. `http://localhost:5500` or `https://your-site.netlify.app`).
   - **Redirect URLs** (add both local and deployed URLs):
     - `http://localhost:5500/login.html`
     - `http://localhost:5500/reset-password.html`
     - `https://your-deployed-site.com/login.html`
     - `https://your-deployed-site.com/reset-password.html`

> **Important**: Password recovery emails rely on `reset-password.html` being listed in Supabase **Redirect URLs**.

### Step 4 — Configure Frontend

Open `js/supabase-config.js` and replace the placeholders:

```js
export const SUPABASE_URL = 'https://YOUR_PROJECT_ID.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY';
```

**Why is the public key safe in browser code?**
Because Dictator Notes is a static frontend site, the `anon` / publishable key is intentionally public so the browser can talk to Supabase directly. Security is enforced by PostgreSQL **Row Level Security (RLS)** policies (`auth.uid() = user_id`) and private storage policies. Never expose a `service_role` key in frontend files.

### Step 5 — Run Locally

ES6 JavaScript modules (`<script type="module">`) require HTTP rather than `file://`.

**Option A — Python static server**

```bash
python -m http.server 5500
```

Then open [http://localhost:5500](http://localhost:5500).

**Option B — VS Code Live Server**

1. Install the **Live Server** extension in VS Code.
2. Right-click `index.html` → **Open with Live Server**.

### Step 6 — Test Your Setup

1. Open `register.html` and create an account.
2. Confirm your email if email confirmation is enabled, then log in via `login.html`.
3. Optionally click **Load Sample Data** on the dashboard to populate demo notes, a class group (`Computer Science Class`), 5 participants (`Arun`, `Priya`, `Kavin`, `Divya`, `Naveen`), and 4 reminders.
4. Create a note, upload a JPG/PNG/WebP picture, refresh the page, and confirm everything persists from Supabase.

---

## Static Deployment

Dictator Notes can be hosted on any static web host with zero build step.

### Netlify

1. Push this folder to a Git repository (or drag-and-drop the folder in Netlify Drop).
2. Set **Build command** to empty and **Publish directory** to `.` (the root folder containing `index.html`).
3. Ensure `js/supabase-config.js` contains your **public** Supabase URL and anon/publishable key.
4. Add your Netlify domain URLs (`login.html` and `reset-password.html`) to Supabase **Authentication → URL Configuration**.
5. Test registration, login, password reset, notes, and image uploads on the live URL.

### Vercel

1. Import your Git repository in Vercel.
2. Choose Framework Preset: **Other**.
3. Leave Build Command empty and set Output Directory to `.`.
4. Deploy and copy the assigned `https://*.vercel.app` URL.
5. Add `https://your-app.vercel.app/login.html` and `https://your-app.vercel.app/reset-password.html` to Supabase **Redirect URLs**.

### Cloudflare Pages

1. Connect your repository in Cloudflare Pages.
2. Leave Build Command empty and set Build Output Directory to `/`.
3. Deploy and add the live `pages.dev` URLs to Supabase **Authentication → URL Configuration**.

---

## Security & Known Limitations

- **Never put `service_role` keys in client code.**
- All user-generated text is escaped (`escapeHtml()`) or rendered with `textContent`, and the Markdown preview escapes all raw HTML **before** formatting.
- Private images and avatars use signed URLs valid for 1 hour and cached only while valid.
- CSV export prefixes spreadsheet formula characters (`=`, `+`, `-`, `@`, tab, CR) with `'`.
- **Browser reminders**: In-app toast alerts and optional browser notifications run while the website is open. Browser timers may be delayed in background tabs; reliable push alerts when the site is closed require a separate scheduled delivery/push service.

---

## Testing Checklist

### Authentication
- [ ] Register a new account and verify validation errors.
- [ ] Handle email confirmation (if enabled in Supabase).
- [ ] Log in, refresh page while logged in, verify session persists.
- [ ] Log out and verify direct visits to `dashboard.html` redirect to `login.html`.
- [ ] Request password reset from `forgot-password.html` and set a new password via `reset-password.html`.

### Notes & Pictures
- [ ] Create a note with Markdown formatting and preview it safely (test pasting `<script>alert(1)</script>` — it must render as plain text).
- [ ] Upload multiple JPG/PNG/WebP images, verify file type and 5 MB validation.
- [ ] Add/edit image captions and open lightbox preview.
- [ ] Remove an image, duplicate a note (confirm deleting the duplicate does not break the original's image).
- [ ] Favorite, pin, search, filter by category, sort, switch grid/list views, and delete a note.

### Attendance
- [ ] Create a group, add/edit/search/remove participants, test duplicate roll number prevention.
- [ ] Mark All Present, Mark All Absent, toggle individual statuses, save attendance.
- [ ] Reload the same date to verify existing records load for editing.
- [ ] Verify percentage matches `((Present + Late) / Total Marked) × 100`.
- [ ] Filter history, edit a past record, and export CSV (test commas/quotes/formula characters like `=1+1` in comments).

### Reminders & Notifications
- [ ] Create, edit, link a note, complete, reopen, and delete reminders.
- [ ] Verify each reminder appears in exactly one section (Overdue, Due Today, Upcoming, or Completed).
- [ ] Create a reminder due within 1 minute and verify in-app toast & bell badge appear without repeating.

### Multi-User Isolation (Security)
- [ ] Register two separate accounts (User A & User B).
- [ ] Confirm User B cannot view User A's notes, images, attendance groups, records, or reminders.
- [ ] Confirm signed image URLs are restricted to the owning user folder in storage.

### Responsive Design
- [ ] Test layout, collapsible mobile sidebar, modals, and attendance tables on desktop, tablet, and phone widths.
