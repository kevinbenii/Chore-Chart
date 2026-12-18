// Weekly points report (CSV) so a family can settle allowances or rewards in a spreadsheet.
// Built in the browser and downloaded directly: nothing leaves the device.
import { rewardStats } from './planner.js';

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
