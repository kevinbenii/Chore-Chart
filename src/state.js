// Saved-data model: validation, clean-up and migration.
// Everything read from localStorage or an imported file goes through here,
// because both can be edited by hand and must be treated as untrusted.
import { defaultDailyMinutes } from './planner.js';

// Name of the localStorage entry (not a secret).
export const STORAGE_KEY = 'intelligentChorePlanner.v2'; // gitleaks:allow
export const LEGACY_KEY = 'seniorMasteryChildren';
export const MAX_IMPORT_BYTES = 200_000;

export const LIMITS = Object.freeze({
  members: 12,
  chores: 40,
  nameLength: 40,
  age: [2, 120],
  minutesPerDay: [5, 240],
  choreMinutes: [1, 180],
  timesPerWeek: [1, 7],
  minAge: [2, 18],
  pastWeeks: 12,
});

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function emptyState() {
  return { version: 2, members: [], chores: [], plan: null, history: [], past: [] };
}

export function cleanText(value, max = LIMITS.nameLength) {
  if (typeof value !== 'string') return '';
  // Drop control characters, collapse whitespace, cap length.
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanInt(value, [min, max]) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value) ? value : newId();
}

export function sanitizeMember(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanText(raw.name);
  const age = cleanInt(raw.age, LIMITS.age);
  if (name.length < 1 || age === null) return null;
  const minutes = cleanInt(raw.minutesPerDay, LIMITS.minutesPerDay) ?? defaultDailyMinutes(age);
  const days =
    Array.isArray(raw.days) && raw.days.length === 7 ? raw.days.map((d) => d === true) : new Array(7).fill(true);
  const avoid = Array.isArray(raw.avoid)
    ? [...new Set(raw.avoid.filter((c) => typeof c === 'string' && ID_PATTERN.test(c)))].slice(0, LIMITS.chores)
    : [];
  return { id: cleanId(raw.id), name, age, minutesPerDay: minutes, days, avoid };
}

/** A cleaned new name, or the current one when none was given. Empty string means the new name is not usable. */
const newName = (item, name) => (name === undefined ? item.name : cleanText(name));

/**
 * A person with a new name, age, minutes per day and available days; id, preferences and past points are kept.
 * Returns { member } or { error } with a message for the form, so a typo never changes the plan.
 */
export function editMember(member, { name, age, minutesPerDay, days }) {
  const nextName = newName(member, name);
  if (!nextName) return { error: 'Enter a name.' };
  const newAge = cleanInt(age === '' ? NaN : age, LIMITS.age);
  if (newAge === null) return { error: `Age must be a whole number from ${LIMITS.age[0]} to ${LIMITS.age[1]}.` };
  const minutes = cleanInt(minutesPerDay === '' ? NaN : minutesPerDay, LIMITS.minutesPerDay);
  if (minutes === null) return { error: `Minutes per day must be a whole number from ${LIMITS.minutesPerDay[0]} to ${LIMITS.minutesPerDay[1]}.` };
  if (!Array.isArray(days) || days.length !== 7 || !days.some((d) => d === true)) return { error: 'Pick at least one day this person is available.' };
  const next = sanitizeMember({ ...member, name: nextName, age: newAge, minutesPerDay: minutes, days });
  return next ? { member: next } : { error: 'That change could not be saved.' };
}

/** Set days for a chore: sorted day numbers, 0 (Mon) to 6 (Sun), each once. Empty means the planner picks. */
function cleanChoreDays(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.slice(0, 7).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
}

export function sanitizeChore(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanText(raw.name);
  const minutes = cleanInt(raw.minutes, LIMITS.choreMinutes);
  const days = cleanChoreDays(raw.days);
  const timesPerWeek = days.length || cleanInt(raw.timesPerWeek, LIMITS.timesPerWeek);
  const minAge = cleanInt(raw.minAge, LIMITS.minAge);
  if (!name || minutes === null || timesPerWeek === null || minAge === null) return null;
  const chore = { id: cleanId(raw.id), name, minutes, timesPerWeek, minAge };
  return days.length ? { ...chore, days } : chore;
}

/**
 * A chore with a new name, length, times per week, minimum age and set days; the id is kept, so preferences still match.
 * Set days decide the times per week; an empty list lets the planner choose the days again.
 * Returns { chore } or { error } with a message for the form.
 */
export function editChore(chore, { name, minutes, timesPerWeek, minAge, days }) {
  const next = { ...chore, name: newName(chore, name), days: cleanChoreDays(days === undefined ? chore.days : days) };
  if (!next.name) return { error: 'Enter a chore name.' };
  const fields = [
    ['minutes', minutes, LIMITS.choreMinutes, 'Minutes'],
    ['timesPerWeek', next.days.length || timesPerWeek, LIMITS.timesPerWeek, 'Times per week'],
    ['minAge', minAge, LIMITS.minAge, 'Minimum age'],
  ];
  for (const [key, value, range, label] of fields) {
    const n = cleanInt(value === '' ? NaN : value, range);
    if (n === null) return { error: `${label} must be a whole number from ${range[0]} to ${range[1]}.` };
    next[key] = n;
  }
  const clean = sanitizeChore(next);
  return clean ? { chore: clean } : { error: 'That change could not be saved.' };
}

/** The household without this person. The state passed in is not changed, so it can be put back. */
export function withoutMember(state, id) {
  return { ...state, members: state.members.filter((m) => m.id !== id) };
}

/** The household without this chore, or anyone's preference about it. The state passed in is not changed. */
export function withoutChore(state, id) {
  return {
    ...state,
    chores: state.chores.filter((c) => c.id !== id),
    members: state.members.map((m) => ({ ...m, avoid: (m.avoid || []).filter((x) => x !== id) })),
  };
}

function uniqueById(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function sanitizeAssignments(raw, members, chores) {
  if (!Array.isArray(raw)) return [];
  const memberIds = new Set(members.map((m) => m.id));
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const seen = new Set();
  const out = [];
  for (const a of raw.slice(0, 7 * LIMITS.chores)) {
    if (!a || typeof a !== 'object') continue;
    const day = Number(a.day);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !choreById.has(a.choreId)) continue;
    const id = `${a.choreId}@${day}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      choreId: a.choreId,
      day,
      memberId: typeof a.memberId === 'string' && memberIds.has(a.memberId) ? a.memberId : null,
      done: a.done === true,
    });
  }
  return out;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WEEK_POINTS = 7 * LIMITS.chores * 36; // 180 minutes = 36 points

/** Weekly point totals kept after a new week is planned. Removing a person removes their totals. */
function sanitizePast(raw, members) {
  if (!Array.isArray(raw)) return [];
  const memberIds = new Set(members.map((m) => m.id));
  const weeks = new Map();
  for (const w of raw.slice(-4 * LIMITS.pastWeeks)) {
    if (!w || typeof w !== 'object' || !DATE_PATTERN.test(String(w.weekStart)) || !Array.isArray(w.rows)) continue;
    const seen = new Set();
    const rows = [];
    for (const r of w.rows.slice(0, LIMITS.members)) {
      const points = cleanInt(r?.points, [0, MAX_WEEK_POINTS]);
      const possible = cleanInt(r?.possible, [1, MAX_WEEK_POINTS]);
      if (points === null || possible === null || points > possible) continue;
      if (!memberIds.has(r.memberId) || seen.has(r.memberId)) continue;
      seen.add(r.memberId);
      rows.push({ memberId: r.memberId, points, possible });
    }
    if (rows.length) weeks.set(String(w.weekStart), { weekStart: String(w.weekStart), rows });
  }
  return [...weeks.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)).slice(-LIMITS.pastWeeks);
}

export function sanitizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  state.members = uniqueById(
    (Array.isArray(raw.members) ? raw.members : []).map(sanitizeMember).filter(Boolean),
  ).slice(0, LIMITS.members);
  state.chores = uniqueById(
    (Array.isArray(raw.chores) ? raw.chores : []).map(sanitizeChore).filter(Boolean),
  ).slice(0, LIMITS.chores);
  // Drop preferences that point at chores that no longer exist.
  const choreIds = new Set(state.chores.map((c) => c.id));
  for (const m of state.members) m.avoid = m.avoid.filter((id) => choreIds.has(id));
  if (raw.plan && typeof raw.plan === 'object' && DATE_PATTERN.test(String(raw.plan.weekStart))) {
    state.plan = {
      weekStart: raw.plan.weekStart,
      signature: typeof raw.plan.signature === 'string' ? raw.plan.signature.slice(0, 64) : '',
      assignments: sanitizeAssignments(raw.plan.assignments, state.members, state.chores),
    };
  }
  state.history = sanitizeAssignments(raw.history, state.members, state.chores);
  state.past = sanitizePast(raw.past, state.members);
  return state;
}

/** Import charts saved by the original single-child generator. */
export function migrateLegacy(rawJson) {
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, LIMITS.members)
      .map((child) => sanitizeMember({ name: child?.name, age: child?.age }))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Parse an exported file. Throws an Error with a friendly message on bad input. */
export function parseImport(text) {
  if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) {
    throw new Error('That file is too large to be a chore plan.');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!raw || raw.app !== 'intelligent-chore-planning') {
    throw new Error('That file was not exported from this planner.');
  }
  const state = sanitizeState(raw.data);
  if (state.members.length === 0 && state.chores.length === 0) {
    throw new Error('That file has no household members or chores.');
  }
  return state;
}

export function exportPayload(state) {
  return JSON.stringify({ app: 'intelligent-chore-planning', version: 2, data: state }, null, 2);
}

/** Short fingerprint of the household, used to flag a plan as out of date. */
export function householdSignature(state) {
  const text = JSON.stringify([
    state.members.map((m) => [m.id, m.age, m.minutesPerDay, m.days, m.avoid || []]),
    state.chores.map((c) => [c.id, c.minutes, c.timesPerWeek, c.minAge, ...(c.days?.length ? [c.days] : [])]),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/** Monday of the week containing `date`, as YYYY-MM-DD in local time. */
export function mondayOf(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return toISODate(d);
}

export function toISODate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return toISODate(new Date(y, m - 1, d + days));
}
