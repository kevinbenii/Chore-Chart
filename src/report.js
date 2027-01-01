// Weekly points report (CSV) so a family can settle allowances or rewards in a spreadsheet.
// Built in the browser and downloaded directly: nothing leaves the device.
import { DAYS, rewardStats, chorePoints, badgesFor } from './planner.js';

export const POINTS_COLUMNS = ['Week of', 'Person', 'Chores done', 'Chores assigned', 'Points earned', 'Points possible', 'Percent done', 'Current streak (days)', 'Best streak (days)'];

/** One CSV cell: quoted when needed, and text that a spreadsheet would run as a formula is defused. */
export function csvCell(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows for every member with at least one chore this week, in household order. */
export function pointsRows(members, chores, plan, { throughDay = 6 } = {}) {
  if (!plan || !Array.isArray(plan.assignments)) return [];
  const known = new Set(chores.map((c) => c.id));
  const rows = [];
  for (const m of members) {
    const mine = plan.assignments.filter((a) => a.memberId === m.id && known.has(a.choreId));
    if (!mine.length) continue;
    const r = rewardStats(m.id, chores, plan.assignments, { throughDay });
    rows.push({
      weekStart: plan.weekStart || '',
      name: m.name,
      done: mine.filter((a) => a.done).length,
      assigned: mine.length,
      points: r.points,
      possible: r.possible,
      percent: r.possible ? Math.round((r.points / r.possible) * 100) : 0,
      streak: r.streak,
      best: r.best,
    });
  }
  return rows;
}

// Optional allowance rate (money per point). Kept on this device only; no currency is assumed.
export const ALLOWANCE_KEY = 'intelligentChorePlanner.allowanceRate';
export const MAX_ALLOWANCE_RATE = 100;

/** Parse a typed or stored rate. Returns a number rounded to cents, or 0 when empty or invalid. */
export function parseAllowanceRate(value) {
  const s = String(value ?? '').trim().replace(/^\$/, '');
  if (!/^\d{1,3}(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return 0;
  const n = Math.round(Number(s) * 100) / 100;
  return n > 0 && n <= MAX_ALLOWANCE_RATE ? n : 0;
}

/** Money amount as text with exactly two decimals (no currency symbol). */
export function formatMoney(n) {
  return (Math.round(n * 100) / 100).toFixed(2);
}

export function pointsCsv(rows, { rate = 0 } = {}) {
  const r0 = parseAllowanceRate(rate);
  const header = r0 ? [...POINTS_COLUMNS, 'Allowance earned'] : POINTS_COLUMNS;
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    const cells = [r.weekStart, r.name, r.done, r.assigned, r.points, r.possible, r.percent, r.streak, r.best];
    if (r0) cells.push(formatMoney(r.points * r0));
    lines.push(cells.map(csvCell).join(','));
  }
  if (r0) {
    const total = rows.reduce((sum, r) => sum + r.points, 0);
    lines.push(['', 'Total', '', '', total, '', '', '', '', formatMoney(total * r0)].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(csvCell('Points: 1 per 5 minutes of chore time (minimum 1). Made with Intelligent Chore Planning.'));
  if (r0) lines.push(csvCell(`Allowance rate: ${formatMoney(r0)} per point.`));
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Printable reward chart: one sheet per person with their chores by day, a tick box for each,
 * and the points (and allowance, when a rate is set) they can earn this week.
 * memberId limits it to one person. People with no chores are left out.
 */
export function rewardChart(members, chores, plan, { memberId = '', rate = 0 } = {}) {
  if (!plan || !Array.isArray(plan.assignments)) return [];
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const r0 = parseAllowanceRate(rate);
  const sheets = [];
  for (const m of members) {
    if (memberId && m.id !== memberId) continue;
    const mine = plan.assignments.filter((a) => a.memberId === m.id && choreById.has(a.choreId) && Number.isInteger(a.day) && a.day >= 0 && a.day <= 6);
    if (!mine.length) continue;
    const days = Array.from({ length: 7 }, (_, day) => mine
      .filter((a) => a.day === day)
      .map((a) => {
        const c = choreById.get(a.choreId);
        return { name: c.name, minutes: c.minutes, points: chorePoints(c.minutes), done: Boolean(a.done) };
      })
      .sort((x, y) => x.name.localeCompare(y.name)));
    const possible = days.flat().reduce((sum, x) => sum + x.points, 0);
    const badges = badgesFor(rewardStats(m.id, chores, mine));
    sheets.push({ memberId: m.id, name: m.name, weekStart: plan.weekStart || '', days, chores: mine.length, possible, maxAllowance: r0 ? formatMoney(possible * r0) : '', badges });
  }
  return sheets;
}

/**
 * The week as plain text for a family group chat, optionally for one person.
 * Days without chores are left out. Returns '' when there is nothing to list.
 */
export function weekText(members, chores, plan, { memberId = '', weekLabel = '' } = {}) {
  if (!plan || !Array.isArray(plan.assignments)) return '';
  const choreMap = new Map(chores.map((c) => [c.id, c]));
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const lines = [];
  DAYS.forEach((dayName, day) => {
    const items = plan.assignments
      .filter((a) => a.day === day && choreMap.has(a.choreId) && (!memberId || a.memberId === memberId))
      .map((a) => ({ who: memberName.get(a.memberId) || 'Needs a helper', chore: choreMap.get(a.choreId), done: Boolean(a.done) }))
      .sort((x, y) => x.who.localeCompare(y.who) || x.chore.name.localeCompare(y.chore.name));
    if (!items.length) return;
    lines.push('', dayName);
    for (const x of items) lines.push(`- ${memberId ? '' : `${x.who}: `}${x.chore.name} (${x.chore.minutes} min)${x.done ? ' - done' : ''}`);
  });
  if (!lines.length) return '';
  const who = memberId && memberName.has(memberId) ? ` for ${memberName.get(memberId)}` : '';
  return [`Chores${who}, week of ${weekLabel || plan.weekStart || ''}`, ...lines].join('\n');
}

/**
 * Today's progress for the plan header: how many of today's chores are done and which are still open,
 * optionally for one person. Open items list the chore and who has it ("Needs a helper" if nobody).
 */
export function todayStatus(members, chores, assignments, day, memberId = '') {
  if (!Array.isArray(assignments) || !Number.isInteger(day) || day < 0 || day > 6) return null;
  const choreName = new Map(chores.map((c) => [c.id, c.name]));
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const items = assignments.filter((a) => a.day === day && choreName.has(a.choreId) && (!memberId || a.memberId === memberId));
  const open = items
    .filter((a) => !a.done)
    .map((a) => ({ chore: choreName.get(a.choreId), who: memberName.get(a.memberId) || 'Needs a helper' }));
  return { total: items.length, done: items.length - open.length, open };
}

/**
 * Past weeks with the outgoing plan's point totals added, for when a different week is planned.
 * A week where nobody earned a point is not recorded, so skipping ahead never adds empty weeks
 * or overwrites a real one. Re-recording a week replaces its earlier totals.
 */
export function recordWeek(past, members, chores, plan) {
  const kept = Array.isArray(past) ? past : [];
  if (!plan?.weekStart || !Array.isArray(plan.assignments)) return kept;
  const rows = members
    .map((m) => ({ memberId: m.id, ...rewardStats(m.id, chores, plan.assignments) }))
    .filter((r) => r.possible > 0)
    .map(({ memberId, points, possible }) => ({ memberId, points, possible }));
  if (!rows.some((r) => r.points > 0)) return kept;
  return [...kept.filter((w) => w.weekStart !== plan.weekStart), { weekStart: plan.weekStart, rows }]
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

/**
 * Table of points for the last few recorded weeks before the one on screen, optionally for one person.
 * Returns { weeks: [iso], rows: [{ name, points: [number|null], total }] }, or null with no past weeks.
 */
export function pastPoints(members, past, beforeWeek, { memberId = '', count = 4 } = {}) {
  const weeks = (Array.isArray(past) ? past : []).filter((w) => w.weekStart < beforeWeek).slice(-count);
  const rows = members
    .filter((m) => !memberId || m.id === memberId)
    .map((m) => {
      const points = weeks.map((w) => w.rows.find((r) => r.memberId === m.id)?.points ?? null);
      return { name: m.name, points, total: points.reduce((sum, p) => sum + (p ?? 0), 0) };
    })
    .filter((r) => r.points.some((p) => p !== null));
  return rows.length ? { weeks: weeks.map((w) => w.weekStart), rows } : null;
}

/** Ids of a day's chores that are still open and have somebody on them, optionally for one person. */
export function openOnDay(assignments, day, memberId = '') {
  return (Array.isArray(assignments) ? assignments : [])
    .filter((a) => a.day === day && a.memberId && !a.done && (!memberId || a.memberId === memberId))
    .map((a) => a.id);
}
