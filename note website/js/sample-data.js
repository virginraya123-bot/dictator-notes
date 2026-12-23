/**
 * Dictator Notes — Optional Sample Data Loader
 * Only runs when the user explicitly clicks "Load Sample Data".
 * Inserts sample notes, group, participants, and reminders owned by the current user,
 * skipping records that already exist to prevent duplicates.
 */

import { supabase } from './supabase-config.js';

const SAMPLE_NOTES = [
  {
    title: 'Database Management Systems',
    category: 'Study',
    tags: ['dbms', 'sql', 'exam'],
    is_favorite: true,
    is_pinned: true,
    content: `# DBMS Quick Revision

## Normalization
- **1NF**: Atomic values in every column
- **2NF**: No partial dependencies on composite primary key
- **3NF**: No transitive dependencies

## Key Concepts
1. Primary Key vs Foreign Key
2. ACID properties (Atomicity, Consistency, Isolation, Durability)
3. Indexing and Query Optimization
4. Row Level Security (RLS) in PostgreSQL`,
  },
  {
    title: 'Web Development Class',
    category: 'Study',
    tags: ['html', 'css', 'javascript'],
    is_favorite: true,
    is_pinned: false,
    content: `## Frontend Fundamentals
- Semantic HTML5 structure for accessibility
- **CSS Grid** for two-dimensional dashboard layouts
- **Flexbox** for aligned navigation bars and cards
- Vanilla JavaScript ES6 modules with async/await

- [x] Build responsive layout
- [ ] Review Supabase Auth flow`,
  },
  {
    title: 'Project Ideas',
    category: 'Project',
    tags: ['ideas', 'college', 'portfolio'],
    is_favorite: false,
    is_pinned: false,
    content: `## Semester Mini-Project Ideas
1. **Dictator Notes** — Notes, attendance & reminders with Supabase
2. **Campus Event Hub** — Club schedules and RSVP tracker
3. **Expense Split** — Simple hostel budget tracker

*Tip*: Focus on clean UI, security policies, and mobile responsiveness.`,
  },
  {
    title: 'Exam Preparation',
    category: 'Important',
    tags: ['exams', 'revision'],
    is_favorite: false,
    is_pinned: false,
    content: `## Study Checklist
- [x] Collect all lecture slides
- [ ] Practice past 3 years question papers
- [ ] Revise SQL joins and normalization
- [ ] Review JavaScript DOM and Promises

**Goal**: Finish core topics 3 days before the exam.`,
  },
  {
    title: 'Weekly Study Plan',
    category: 'Personal',
    tags: ['schedule', 'weekly'],
    is_favorite: false,
    is_pinned: false,
    content: `## Weekly Focus
- **Monday**: DBMS & SQL Queries
- **Tuesday**: Web Development Lab
- **Wednesday**: Data Structures Practice
- **Thursday**: Mini-Project Progress
- **Friday**: Group Revision & Quiz`,
  },
];

const SAMPLE_GROUP = {
  name: 'Computer Science Class',
  description: 'Sample attendance group for semester CS lectures.',
};

const SAMPLE_PARTICIPANTS = [
  { roll_number: '01', full_name: 'Arun' },
  { roll_number: '02', full_name: 'Priya' },
  { roll_number: '03', full_name: 'Kavin' },
  { roll_number: '04', full_name: 'Divya' },
  { roll_number: '05', full_name: 'Naveen' },
];

function futureIso(daysFromNow, hour = 10, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export async function loadSampleDataForUser(userId) {
  if (!supabase || !userId) throw new Error('User not authenticated.');

  let createdNotes = 0;
  let createdParticipants = 0;
  let createdReminders = 0;

  // 1. Insert sample notes (skip existing titles)
  const { data: existingNotes } = await supabase
    .from('notes')
    .select('id, title')
    .eq('user_id', userId);
  const existingTitles = new Set((existingNotes || []).map((n) => n.title.toLowerCase()));

  const notesToInsert = SAMPLE_NOTES.filter((n) => !existingTitles.has(n.title.toLowerCase())).map(
    (n) => ({ ...n, user_id: userId })
  );

  let firstNoteId = existingNotes?.[0]?.id || null;
  if (notesToInsert.length > 0) {
    const { data: insertedNotes, error: notesErr } = await supabase
      .from('notes')
      .insert(notesToInsert)
      .select('id, title');
    if (notesErr) throw notesErr;
    createdNotes = insertedNotes?.length || 0;
    if (!firstNoteId && insertedNotes?.[0]) {
      firstNoteId = insertedNotes[0].id;
    }
  }

  // 2. Insert sample attendance group (if missing)
  const { data: existingGroups } = await supabase
    .from('attendance_groups')
    .select('id, name')
    .eq('user_id', userId);

  let groupId = (existingGroups || []).find(
    (g) => g.name.toLowerCase() === SAMPLE_GROUP.name.toLowerCase()
  )?.id;

  if (!groupId) {
    const { data: newGroup, error: grpErr } = await supabase
      .from('attendance_groups')
      .insert({ ...SAMPLE_GROUP, user_id: userId })
      .select('id')
      .single();
    if (grpErr) throw grpErr;
    groupId = newGroup.id;
  }

  // 3. Insert sample participants (skip existing roll numbers)
  const { data: existingParticipants } = await supabase
    .from('participants')
    .select('id, roll_number')
    .eq('user_id', userId)
    .eq('group_id', groupId);

  const existingRolls = new Set(
    (existingParticipants || []).map((p) => (p.roll_number || '').trim().toLowerCase())
  );

  const participantsToInsert = SAMPLE_PARTICIPANTS.filter(
    (p) => !existingRolls.has(p.roll_number.toLowerCase())
  ).map((p) => ({
    ...p,
    group_id: groupId,
    user_id: userId,
  }));

  if (participantsToInsert.length > 0) {
    const { data: insertedParts, error: partErr } = await supabase
      .from('participants')
      .insert(participantsToInsert)
      .select('id');
    if (partErr) throw partErr;
    createdParticipants = insertedParts?.length || 0;
  }

  // 4. Insert sample reminders with dates relative to today (skip existing titles)
  const sampleReminders = [
    {
      title: 'Submit Assignment',
      description: 'Upload the completed SQL & ER diagram assignment before deadline.',
      due_at: futureIso(0, 18, 0),
      priority: 'high',
      linked_note_id: firstNoteId,
    },
    {
      title: 'Review Class Notes',
      description: 'Go through today’s Web Development and DBMS notes.',
      due_at: futureIso(1, 9, 30),
      priority: 'medium',
      linked_note_id: firstNoteId,
    },
    {
      title: 'Prepare for Exam',
      description: 'Solve two previous semester question papers.',
      due_at: futureIso(3, 14, 0),
      priority: 'high',
      linked_note_id: null,
    },
    {
      title: 'Complete Project Presentation',
      description: 'Finalize slides and demo checklist for Dictator Notes presentation.',
      due_at: futureIso(5, 11, 0),
      priority: 'low',
      linked_note_id: null,
    },
  ];

  const { data: existingReminders } = await supabase
    .from('reminders')
    .select('title')
    .eq('user_id', userId);
  const existingRemTitles = new Set((existingReminders || []).map((r) => r.title.toLowerCase()));

  const remindersToInsert = sampleReminders
    .filter((r) => !existingRemTitles.has(r.title.toLowerCase()))
    .map((r) => ({ ...r, user_id: userId }));

  if (remindersToInsert.length > 0) {
    const { data: insertedRems, error: remErr } = await supabase
      .from('reminders')
      .insert(remindersToInsert)
      .select('id');
    if (remErr) throw remErr;
    createdReminders = insertedRems?.length || 0;
  }

  return { createdNotes, createdParticipants, createdReminders };
}
