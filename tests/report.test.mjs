import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, pointsRows, pointsCsv, POINTS_COLUMNS, parseAllowanceRate, formatMoney } from '../src/report.js';

const members = [{ id: 'm1', name: 'Ama' }, { id: 'm2', name: '=HYPERLINK("x")' }, { id: 'm3', name: 'Kofi' }];
const chores = [{ id: 'c1', name: 'Dishes', minutes: 15 }, { id: 'c2', name: 'Trash', minutes: 5 }];
const plan = {
  weekStart: '2026-12-14',
  assignments: [
    { id: 'a1', choreId: 'c1', day: 0, memberId: 'm1', done: true },
    { id: 'a2', choreId: 'c2', day: 1, memberId: 'm1', done: false },
    { id: 'a3', choreId: 'c2', day: 0, memberId: 'm2', done: true },
    { id: 'a4', choreId: 'gone', day: 2, memberId: 'm3', done: true },
  ],
};

test('pointsRows totals each person and skips people with no (known) chores', () => {
  const rows = pointsRows(members, chores, plan, { throughDay: 6 });
  assert.deepEqual(rows.map((r) => r.name), ['Ama', '=HYPERLINK("x")']);
  assert.deepEqual(rows[0], { weekStart: '2026-12-14', name: 'Ama', done: 1, assigned: 2, points: 3, possible: 4, percent: 75, streak: 0, best: 1 });
  assert.equal(rows[1].percent, 100);
});

test('pointsRows handles a missing plan', () => {
  assert.deepEqual(pointsRows(members, chores, null), []);
  assert.deepEqual(pointsRows(members, chores, {}), []);
});

test('csvCell defuses formulas and quotes commas and quotes', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('-2'), "'-2");
  assert.equal(csvCell('@sum'), "'@sum");
  assert.equal(csvCell('a, b'), '"a, b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('two\nlines'), 'two lines');
  assert.equal(csvCell(-3), '-3');
  assert.equal(csvCell(NaN), '');
});

test('pointsCsv has a header, one line per person and a note', () => {
  const csv = pointsCsv(pointsRows(members, chores, plan));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], POINTS_COLUMNS.join(','));
  assert.equal(lines[1], '2026-12-14,Ama,1,2,3,4,75,0,1');
  assert.equal(lines[2], `2026-12-14,"'=HYPERLINK(""x"")",1,1,1,1,100,1,1`);
  assert.match(lines.at(-1), /^Points: 1 per 5 minutes/);
});

test('parseAllowanceRate accepts money-like rates and rejects the rest', () => {
  assert.equal(parseAllowanceRate('0.25'), 0.25);
  assert.equal(parseAllowanceRate('$1.5'), 1.5);
  assert.equal(parseAllowanceRate('.1'), 0.1);
  assert.equal(parseAllowanceRate(' 2 '), 2);
  assert.equal(parseAllowanceRate('100'), 100);
  for (const bad of ['', null, undefined, '0', '0.00', '-1', '101', '1e2', '1.234', 'abc', '=1', '1,5', 'Infinity']) {
    assert.equal(parseAllowanceRate(bad), 0, String(bad));
  }
});

test('pointsCsv adds an allowance column, a total row and the rate when a rate is set', () => {
  const csv = pointsCsv(pointsRows(members, chores, plan), { rate: 0.25 });
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], [...POINTS_COLUMNS, 'Allowance earned'].join(','));
  assert.equal(lines[1], '2026-12-14,Ama,1,2,3,4,75,0,1,0.75');
  assert.equal(lines[3], ',Total,,,4,,,,,1.00');
  assert.equal(lines.at(-1), 'Allowance rate: 0.25 per point.');
  assert.equal(formatMoney(0.1 + 0.2), '0.30');
});

test('pointsCsv ignores an invalid rate', () => {
  const csv = pointsCsv(pointsRows(members, chores, plan), { rate: 'lots' });
  assert.equal(csv.split('\r\n')[0], POINTS_COLUMNS.join(','));
  assert.doesNotMatch(csv, /Allowance/);
});
