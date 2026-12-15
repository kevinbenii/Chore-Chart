// Read-only share links for one person's chores.
// The list travels inside the URL fragment (#view=...), which browsers never send to a
// server, so sharing needs no backend and no account. Anything decoded from a link is
// untrusted: it is size-capped, re-validated and only ever rendered with textContent.
import { cleanText, LIMITS } from './state.js';

export const SHARE_PREFIX = '#view=';
export const MAX_SHARE_CHARS = 6000;
export const MAX_SHARE_ITEMS = 70; // 7 days x 10 chores is plenty for one person
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code) {
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** The chores one person has this week, as compact [day, chore name, minutes, done] rows. */
export function shareItems(plan, chores, memberId) {
  const byId = new Map(chores.map((c) => [c.id, c]));
  return plan.assignments
    .filter((a) => a.memberId === memberId && byId.has(a.choreId))
    .sort((a, b) => a.day - b.day)
    .slice(0, MAX_SHARE_ITEMS)
    .map((a) => [a.day, byId.get(a.choreId).name, byId.get(a.choreId).minutes, a.done ? 1 : 0]);
}

/** URL fragment for a read-only list. */
export function encodeShare({ name, weekStart, items }) {
  return SHARE_PREFIX + toBase64Url(JSON.stringify({ v: 1, n: name, w: weekStart, i: items }));
}

/** Parse and validate a fragment. Returns { name, weekStart, items } or null. */
export function decodeShare(hash) {
  if (typeof hash !== 'string' || !hash.startsWith(SHARE_PREFIX) || hash.length > MAX_SHARE_CHARS) return null;
  let data;
  try {
    data = JSON.parse(fromBase64Url(hash.slice(SHARE_PREFIX.length)));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1 || !Array.isArray(data.i)) return null;
  const name = cleanText(data.n);
  const weekStart = typeof data.w === 'string' && DATE_PATTERN.test(data.w) ? data.w : null;
  if (!name || !weekStart) return null;
  const items = [];
  for (const row of data.i.slice(0, MAX_SHARE_ITEMS)) {
    if (!Array.isArray(row)) continue;
    const [day, chore, minutes, done] = row;
    const choreName = cleanText(chore);
    const [lo, hi] = LIMITS.choreMinutes;
    if (!Number.isInteger(day) || day < 0 || day > 6 || !choreName) continue;
    if (!Number.isInteger(minutes) || minutes < lo || minutes > hi) continue;
    items.push({ day, chore: choreName, minutes, done: done === 1 });
  }
  return { name, weekStart, items };
}

/* ---------- calendar file (.ics) ---------- */
// One all-day event per chore, so a person can drop their week into Google, Apple or
// Outlook calendar. Built locally; nothing is uploaded. Text is escaped per RFC 5545.
function icsText(value) {
  return String(value).replace(/[\;,]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, ' ');
}

function icsDate(weekStart, day) {
  const d = new Date(`${weekStart}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + day);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

/** iCalendar text for { name, weekStart, items: [{ day, chore, minutes, done }] }. */
export function toIcs({ name, weekStart, items }, now = new Date()) {
  if (!DATE_PATTERN.test(weekStart || '')) return '';
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kevin Beni//Chore Planner//EN', 'CALSCALE:GREGORIAN'];
  items.slice(0, MAX_SHARE_ITEMS).forEach((item, n) => {
    const start = icsDate(weekStart, item.day);
    const end = icsDate(weekStart, item.day + 1);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${weekStart}-${n}-${start}@chore-planner`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${icsText(`${item.chore} (${item.minutes} min)`)}`,
      `DESCRIPTION:${icsText(`Chore for ${name}`)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Items from shareItems() rows ([day, chore, minutes, done]) in the object form toIcs() takes. */
export function rowsToItems(rows) {
  return rows.map(([day, chore, minutes, done]) => ({ day, chore, minutes, done: done === 1 }));
}
