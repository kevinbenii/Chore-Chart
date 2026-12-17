import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, pointsRows, pointsCsv, POINTS_COLUMNS } from '../src/report.js';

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
