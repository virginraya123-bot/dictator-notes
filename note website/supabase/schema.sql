-- ============================================================================
-- NoteSpace — Complete Supabase Database Schema, RLS & Storage Policies
-- Run this entire script inside the Supabase SQL Editor.
-- Safe for PostgreSQL 15+ (Supabase default).
-- ============================================================================

-- Enable pgcrypto for gen_random_uuid() (usually enabled by default on Supabase)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. UTILITY TRIGGER FUNCTION FOR updated_at
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. TABLES
-- ============================================================================

-- 2.1 Profiles Table
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),
    avatar_path TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.2 User Preferences Table
CREATE TABLE IF NOT EXISTS public.user_preferences (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
    in_app_notifications BOOLEAN NOT NULL DEFAULT true,
    browser_notifications BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.3 Notes Table
CREATE TABLE IF NOT EXISTS public.notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 200),
    content TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Other' CHECK (char_length(btrim(category)) > 0 AND char_length(category) <= 60),
    tags TEXT[] NOT NULL DEFAULT '{}',
    is_favorite BOOLEAN NOT NULL DEFAULT false,
    is_pinned BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Enables composite foreign keys that guarantee same-user ownership
    CONSTRAINT notes_id_user_unique UNIQUE (id, user_id)
);

-- 2.4 Note Images Table
CREATE TABLE IF NOT EXISTS public.note_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    note_id UUID NOT NULL,
    storage_path TEXT NOT NULL CHECK (char_length(btrim(storage_path)) > 0),
    caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Prevents linking an image record to another user's note
    CONSTRAINT note_images_note_owner_fk
        FOREIGN KEY (note_id, user_id)
        REFERENCES public.notes (id, user_id)
        ON DELETE CASCADE
);

-- 2.5 Attendance Groups Table
CREATE TABLE IF NOT EXISTS public.attendance_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0 AND char_length(name) <= 120),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT attendance_groups_id_user_unique UNIQUE (id, user_id)
);

-- 2.6 Participants Table
CREATE TABLE IF NOT EXISTS public.participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL,
    full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) > 0 AND char_length(full_name) <= 120),
    roll_number TEXT CHECK (roll_number IS NULL OR char_length(roll_number) <= 40),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Prevents adding a participant to another user's group
    CONSTRAINT participants_group_owner_fk
        FOREIGN KEY (group_id, user_id)
        REFERENCES public.attendance_groups (id, user_id)
        ON DELETE CASCADE,
    -- Enables composite FK from attendance_records ensuring participant + group + user match
    CONSTRAINT participants_id_group_user_unique UNIQUE (id, group_id, user_id)
);

-- Prevent duplicate non-empty roll numbers inside the same group (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS participants_group_roll_unique_idx
    ON public.participants (group_id, lower(btrim(roll_number)))
    WHERE roll_number IS NOT NULL AND btrim(roll_number) <> '';

-- 2.7 Attendance Records Table
CREATE TABLE IF NOT EXISTS public.attendance_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL,
    participant_id UUID NOT NULL,
    attendance_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
    comment TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One attendance status per participant per date
    CONSTRAINT attendance_records_participant_date_unique UNIQUE (participant_id, attendance_date),
    -- Guarantees participant belongs to the specified group AND user
    CONSTRAINT attendance_records_participant_owner_fk
        FOREIGN KEY (participant_id, group_id, user_id)
        REFERENCES public.participants (id, group_id, user_id)
        ON DELETE CASCADE
);

-- 2.8 Reminders Table
CREATE TABLE IF NOT EXISTS public.reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 200),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
    due_at TIMESTAMPTZ NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    is_completed BOOLEAN NOT NULL DEFAULT false,
    linked_note_id UUID,
    notified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Guarantees linked_note_id (when set) belongs to the same user; clears only linked_note_id on note delete
    CONSTRAINT reminders_linked_note_owner_fk
        FOREIGN KEY (linked_note_id, user_id)
        REFERENCES public.notes (id, user_id)
        ON DELETE SET NULL (linked_note_id)
);

-- ============================================================================
-- 3. INDEXES FOR PERFORMANCE
-- ============================================================================
CREATE INDEX IF NOT EXISTS notes_user_updated_idx ON public.notes (user_id, is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS notes_user_favorite_idx ON public.notes (user_id, is_favorite) WHERE is_favorite = true;
CREATE INDEX IF NOT EXISTS notes_user_category_idx ON public.notes (user_id, category);
CREATE INDEX IF NOT EXISTS notes_tags_gin_idx ON public.notes USING GIN (tags);

CREATE INDEX IF NOT EXISTS note_images_note_idx ON public.note_images (note_id, user_id);
CREATE INDEX IF NOT EXISTS attendance_groups_user_idx ON public.attendance_groups (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS participants_group_idx ON public.participants (group_id, user_id);
CREATE INDEX IF NOT EXISTS attendance_records_group_date_idx ON public.attendance_records (user_id, group_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS attendance_records_date_idx ON public.attendance_records (user_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS reminders_user_due_idx ON public.reminders (user_id, is_completed, due_at ASC);
CREATE INDEX IF NOT EXISTS reminders_linked_note_idx ON public.reminders (linked_note_id) WHERE linked_note_id IS NOT NULL;

-- ============================================================================
-- 4. UPDATED_AT TRIGGERS
-- ============================================================================
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_user_preferences_updated_at ON public.user_preferences;
CREATE TRIGGER trg_user_preferences_updated_at
    BEFORE UPDATE ON public.user_preferences
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_notes_updated_at ON public.notes;
CREATE TRIGGER trg_notes_updated_at
    BEFORE UPDATE ON public.notes
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_groups_updated_at ON public.attendance_groups;
CREATE TRIGGER trg_attendance_groups_updated_at
    BEFORE UPDATE ON public.attendance_groups
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_records_updated_at ON public.attendance_records;
CREATE TRIGGER trg_attendance_records_updated_at
    BEFORE UPDATE ON public.attendance_records
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_reminders_updated_at ON public.reminders;
CREATE TRIGGER trg_reminders_updated_at
    BEFORE UPDATE ON public.reminders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. AUTO-INITIALIZE PROFILE & PREFERENCES ON SIGN UP
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name)
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
            split_part(COALESCE(NEW.email, 'User'), '@', 1)
        )
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.user_preferences (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Reset notified_at automatically when a reminder is rescheduled or reopened
CREATE OR REPLACE FUNCTION public.reset_reminder_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF (NEW.due_at IS DISTINCT FROM OLD.due_at)
       OR (OLD.is_completed = true AND NEW.is_completed = false) THEN
        NEW.notified_at = NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reminders_reset_notify ON public.reminders;
CREATE TRIGGER trg_reminders_reset_notify
    BEFORE UPDATE ON public.reminders
    FOR EACH ROW EXECUTE FUNCTION public.reset_reminder_notification();

-- ============================================================================
-- 6. PRIVILEGES & ROW LEVEL SECURITY (RLS)
-- ============================================================================
REVOKE ALL ON TABLE
    public.profiles,
    public.user_preferences,
    public.notes,
    public.note_images,
    public.attendance_groups,
    public.participants,
    public.attendance_records,
    public.reminders
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.profiles,
    public.user_preferences,
    public.notes,
    public.note_images,
    public.attendance_groups,
    public.participants,
    public.attendance_records,
    public.reminders
TO authenticated;

-- Enable RLS on all user-owned tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;

-- Profiles Policies
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_delete_own" ON public.profiles;

CREATE POLICY "profiles_select_own" ON public.profiles
    FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "profiles_insert_own" ON public.profiles
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY "profiles_update_own" ON public.profiles
    FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "profiles_delete_own" ON public.profiles
    FOR DELETE TO authenticated USING (auth.uid() = id);

-- User Preferences Policies
DROP POLICY IF EXISTS "user_preferences_select_own" ON public.user_preferences;
DROP POLICY IF EXISTS "user_preferences_insert_own" ON public.user_preferences;
DROP POLICY IF EXISTS "user_preferences_update_own" ON public.user_preferences;
DROP POLICY IF EXISTS "user_preferences_delete_own" ON public.user_preferences;

CREATE POLICY "user_preferences_select_own" ON public.user_preferences
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "user_preferences_insert_own" ON public.user_preferences
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "user_preferences_update_own" ON public.user_preferences
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "user_preferences_delete_own" ON public.user_preferences
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Notes Policies
DROP POLICY IF EXISTS "notes_select_own" ON public.notes;
DROP POLICY IF EXISTS "notes_insert_own" ON public.notes;
DROP POLICY IF EXISTS "notes_update_own" ON public.notes;
DROP POLICY IF EXISTS "notes_delete_own" ON public.notes;

CREATE POLICY "notes_select_own" ON public.notes
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "notes_insert_own" ON public.notes
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "notes_update_own" ON public.notes
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "notes_delete_own" ON public.notes
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Note Images Policies
DROP POLICY IF EXISTS "note_images_select_own" ON public.note_images;
DROP POLICY IF EXISTS "note_images_insert_own" ON public.note_images;
DROP POLICY IF EXISTS "note_images_update_own" ON public.note_images;
DROP POLICY IF EXISTS "note_images_delete_own" ON public.note_images;

CREATE POLICY "note_images_select_own" ON public.note_images
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "note_images_insert_own" ON public.note_images
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() = user_id
        AND split_part(storage_path, '/', 1) = auth.uid()::text
    );
CREATE POLICY "note_images_update_own" ON public.note_images
    FOR UPDATE TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (
        auth.uid() = user_id
        AND split_part(storage_path, '/', 1) = auth.uid()::text
    );
CREATE POLICY "note_images_delete_own" ON public.note_images
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Attendance Groups Policies
DROP POLICY IF EXISTS "attendance_groups_select_own" ON public.attendance_groups;
DROP POLICY IF EXISTS "attendance_groups_insert_own" ON public.attendance_groups;
DROP POLICY IF EXISTS "attendance_groups_update_own" ON public.attendance_groups;
DROP POLICY IF EXISTS "attendance_groups_delete_own" ON public.attendance_groups;

CREATE POLICY "attendance_groups_select_own" ON public.attendance_groups
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "attendance_groups_insert_own" ON public.attendance_groups
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "attendance_groups_update_own" ON public.attendance_groups
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "attendance_groups_delete_own" ON public.attendance_groups
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Participants Policies
DROP POLICY IF EXISTS "participants_select_own" ON public.participants;
DROP POLICY IF EXISTS "participants_insert_own" ON public.participants;
DROP POLICY IF EXISTS "participants_update_own" ON public.participants;
DROP POLICY IF EXISTS "participants_delete_own" ON public.participants;

CREATE POLICY "participants_select_own" ON public.participants
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "participants_insert_own" ON public.participants
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "participants_update_own" ON public.participants
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "participants_delete_own" ON public.participants
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Attendance Records Policies
DROP POLICY IF EXISTS "attendance_records_select_own" ON public.attendance_records;
DROP POLICY IF EXISTS "attendance_records_insert_own" ON public.attendance_records;
DROP POLICY IF EXISTS "attendance_records_update_own" ON public.attendance_records;
DROP POLICY IF EXISTS "attendance_records_delete_own" ON public.attendance_records;

CREATE POLICY "attendance_records_select_own" ON public.attendance_records
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "attendance_records_insert_own" ON public.attendance_records
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "attendance_records_update_own" ON public.attendance_records
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "attendance_records_delete_own" ON public.attendance_records
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Reminders Policies
DROP POLICY IF EXISTS "reminders_select_own" ON public.reminders;
DROP POLICY IF EXISTS "reminders_insert_own" ON public.reminders;
DROP POLICY IF EXISTS "reminders_update_own" ON public.reminders;
DROP POLICY IF EXISTS "reminders_delete_own" ON public.reminders;

CREATE POLICY "reminders_select_own" ON public.reminders
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "reminders_insert_own" ON public.reminders
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "reminders_update_own" ON public.reminders
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "reminders_delete_own" ON public.reminders
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 7. PRIVATE STORAGE BUCKETS & POLICIES
-- ============================================================================

-- Note images bucket (private, max 5 MB, JPG/JPEG/PNG/WebP only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'note-images',
    'note-images',
    false,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Avatars bucket (private, max 2 MB, JPG/JPEG/PNG/WebP only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'avatars',
    'avatars',
    false,
    2097152,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Note Images Storage Policies: paths must follow <user_id>/<note_id>/<filename>.(jpg|jpeg|png|webp)
DROP POLICY IF EXISTS "note_images_storage_select" ON storage.objects;
DROP POLICY IF EXISTS "note_images_storage_insert" ON storage.objects;
DROP POLICY IF EXISTS "note_images_storage_update" ON storage.objects;
DROP POLICY IF EXISTS "note_images_storage_delete" ON storage.objects;

CREATE POLICY "note_images_storage_select" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'note-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

CREATE POLICY "note_images_storage_insert" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'note-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 2
        AND name ~* '^[0-9a-f-]+/[0-9a-f-]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$'
    );

CREATE POLICY "note_images_storage_update" ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'note-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'note-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 2
        AND name ~* '^[0-9a-f-]+/[0-9a-f-]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$'
    );

CREATE POLICY "note_images_storage_delete" ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'note-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Avatars Storage Policies: paths must follow <user_id>/<filename>.(jpg|jpeg|png|webp)
DROP POLICY IF EXISTS "avatars_storage_select" ON storage.objects;
DROP POLICY IF EXISTS "avatars_storage_insert" ON storage.objects;
DROP POLICY IF EXISTS "avatars_storage_update" ON storage.objects;
DROP POLICY IF EXISTS "avatars_storage_delete" ON storage.objects;

CREATE POLICY "avatars_storage_select" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

CREATE POLICY "avatars_storage_insert" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 1
        AND name ~* '^[0-9a-f-]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$'
    );

CREATE POLICY "avatars_storage_update" ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 1
        AND name ~* '^[0-9a-f-]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$'
    );

CREATE POLICY "avatars_storage_delete" ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- ============================================================================
-- DONE! Verify tables, RLS policies, and buckets in the Supabase Dashboard.
-- ============================================================================
