// Read-only share links for one person's chores.
// The list travels inside the URL fragment (#view=...), which browsers never send to a
// server, so sharing needs no backend and no account. Anything decoded from a link is
// untrusted: it is size-capped, re-validated and only ever rendered with textContent.
import { cleanText, LIMITS } from './state.js';
import { swapOptions } from './planner.js';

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

/* ---------- trade requests ---------- */
// A person asks someone else to trade one chore for one of theirs. The request travels in
// the URL fragment (#trade=...) like a share link; opening it on the device that holds the
// family plan shows Accept / Decline. Nothing changes until the other person accepts, and
// the trade is re-checked against the current plan and the planner's rules at that moment.
export const TRADE_PREFIX = '#trade=';
export const MAX_TRADE_CHARS = 1200;
const ASSIGNMENT_ID = /^[A-Za-z0-9_-]{1,64}@[0-6]$/;

/** URL fragment for "from" offering assignment giveId in exchange for "to"'s takeId. */
export function encodeTrade({ weekStart, giveId, takeId, from, to, give, take }) {
  return TRADE_PREFIX + toBase64Url(JSON.stringify({ v: 1, w: weekStart, g: giveId, t: takeId, f: from, o: to, gn: give, tn: take }));
}

/** Parse and validate a trade fragment. Returns the request or null. */
export function decodeTrade(hash) {
  if (typeof hash !== 'string' || !hash.startsWith(TRADE_PREFIX) || hash.length > MAX_TRADE_CHARS) return null;
  let data;
  try {
    data = JSON.parse(fromBase64Url(hash.slice(TRADE_PREFIX.length)));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;
  const req = {
    weekStart: typeof data.w === 'string' && DATE_PATTERN.test(data.w) ? data.w : null,
    giveId: typeof data.g === 'string' && ASSIGNMENT_ID.test(data.g) ? data.g : null,
    takeId: typeof data.t === 'string' && ASSIGNMENT_ID.test(data.t) ? data.t : null,
    from: cleanText(data.f),
    to: cleanText(data.o),
    give: cleanText(data.gn),
    take: cleanText(data.tn),
  };
  if (Object.values(req).some((v) => !v) || req.giveId === req.takeId) return null;
  return req;
}

/** The trade fragment for two assignments in the current plan, or null if they are not a valid trade. */
export function tradeRequest(plan, members, chores, giveId, takeId) {
  if (!plan || !swapOptions(members, chores, plan.assignments, giveId).some((o) => o.id === takeId)) return null;
  const a = plan.assignments.find((x) => x.id === giveId);
  const b = plan.assignments.find((x) => x.id === takeId);
  const name = (list, id) => list.find((x) => x.id === id)?.name;
  return encodeTrade({
    weekStart: plan.weekStart, giveId, takeId,
    from: name(members, a.memberId), to: name(members, b.memberId),
    give: name(chores, a.choreId), take: name(chores, b.choreId),
  });
}

/**
 * Check a decoded request against the plan on this device.
 * Returns { ok: true } or { ok: false, reason } with a message for the person.
 */
export function checkTrade(req, plan, members, chores) {
  if (!req) return { ok: false, reason: 'This trade request link is broken or incomplete.' };
  if (!plan || plan.weekStart !== req.weekStart) {
    return { ok: false, reason: 'This trade is for a week that is not planned on this device. Open it on the device that has the family plan.' };
  }
  const a = plan.assignments.find((x) => x.id === req.giveId);
  const b = plan.assignments.find((x) => x.id === req.takeId);
  const name = (list, id) => list.find((x) => x.id === id)?.name;
  if (!a || !b || name(members, a.memberId) !== req.from || name(members, b.memberId) !== req.to ||
      name(chores, a.choreId) !== req.give || name(chores, b.choreId) !== req.take) {
    return { ok: false, reason: 'The plan has changed since this request was sent, so it can no longer be accepted.' };
  }
  if (!swapOptions(members, chores, plan.assignments, req.giveId).some((o) => o.id === req.takeId)) {
    return { ok: false, reason: 'This trade no longer fits the rules (a chore may be done, or someone is out of time that day).' };
  }
  return { ok: true };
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
