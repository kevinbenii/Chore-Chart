import test from 'node:test';
import assert from 'node:assert/strict';
import { openOnDay, csvCell, pointsRows, pointsCsv, POINTS_COLUMNS, parseAllowanceRate, formatMoney, rewardChart, weekText, todayStatus, recordWeek, pastPoints } from '../src/report.js';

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

test('rewardChart builds one sheet per person with chores by day and points', () => {
  const sheets = rewardChart(members, chores, plan);
  assert.deepEqual(sheets.map((s) => s.name), ['Ama', '=HYPERLINK("x")']);
  const ama = sheets[0];
  assert.equal(ama.weekStart, '2026-12-14');
  assert.equal(ama.days.length, 7);
  assert.deepEqual(ama.days[0], [{ name: 'Dishes', minutes: 15, points: 3, done: true }]);
  assert.deepEqual(ama.days[1], [{ name: 'Trash', minutes: 5, points: 1, done: false }]);
  assert.equal(ama.possible, 4);
  assert.equal(ama.chores, 2);
  assert.equal(ama.maxAllowance, '');
});

test('rewardChart can show one person and adds the allowance at full points', () => {
  const sheets = rewardChart(members, chores, plan, { memberId: 'm1', rate: '0.25' });
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].maxAllowance, '1.00');
  assert.deepEqual(rewardChart(members, chores, plan, { memberId: 'm3' }), []);
  assert.deepEqual(rewardChart(members, chores, null), []);
  const bad = { assignments: [{ id: 'x', choreId: 'c1', day: 9, memberId: 'm1' }] };
  assert.deepEqual(rewardChart(members, chores, bad), []);
});

test('rewardChart lists every badge with what is already earned', () => {
  const [ama, other] = rewardChart(members, chores, plan);
  assert.deepEqual(ama.badges.map((b) => b.id), ['first', 'half', 'streak3', 'full']);
  assert.deepEqual(ama.badges.filter((b) => b.earned).map((b) => b.id), ['first', 'half']);
  assert.deepEqual(other.badges.filter((b) => b.earned).map((b) => b.id), ['first', 'half', 'full']);
});

test('todayStatus counts today\'s chores and lists the open ones with who has them', () => {
  const asg = [...plan.assignments, { id: 'a5', choreId: 'c1', day: 0, memberId: null, done: false }, { id: 'a6', choreId: 'c2', day: 0, memberId: 'm3', done: false }];
  const t = todayStatus(members, chores, asg, 0);
  assert.equal(t.total, 4);
  assert.equal(t.done, 2);
  assert.deepEqual(t.open, [{ chore: 'Dishes', who: 'Needs a helper' }, { chore: 'Trash', who: 'Kofi' }]);
  assert.deepEqual(todayStatus(members, chores, asg, 0, 'm1'), { total: 1, done: 1, open: [] });
  assert.equal(todayStatus(members, chores, asg, 5).total, 0);
  assert.equal(todayStatus(members, chores, asg, 7), null);
  assert.equal(todayStatus(members, chores, null, 0), null);
});

test('recordWeek keeps point totals, replaces the same week and skips weeks with no points', () => {
  const past = recordWeek([], members, chores, plan);
  assert.deepEqual(past, [{ weekStart: '2026-12-14', rows: [{ memberId: 'm1', points: 3, possible: 4 }, { memberId: 'm2', points: 1, possible: 1 }] }]);
  const undone = { ...plan, assignments: plan.assignments.map((a) => ({ ...a, done: false })) };
  assert.equal(recordWeek(past, members, chores, undone), past);
  const allDone = { ...plan, assignments: plan.assignments.map((a) => ({ ...a, done: true })) };
  const again = recordWeek(past, members, chores, allDone);
  assert.equal(again.length, 1);
  assert.equal(again[0].rows[0].points, 4);
  assert.deepEqual(recordWeek(undefined, members, chores, null), []);
});

test('pastPoints shows the last weeks before the current one, with totals', () => {
  const week = (weekStart, points) => ({ weekStart, rows: [{ memberId: 'm1', points, possible: 9 }] });
  const past = [week('2026-11-16', 1), week('2026-11-23', 2), week('2026-11-30', 3), week('2026-12-07', 4), week('2026-12-14', 5), week('2026-12-21', 6)];
  const t = pastPoints(members, past, '2026-12-21');
  assert.deepEqual(t.weeks, ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(t.rows, [{ name: 'Ama', points: [2, 3, 4, 5], total: 14 }]);
  assert.equal(pastPoints(members, past, '2026-12-21', { memberId: 'm3' }), null);
  assert.equal(pastPoints(members, [], '2026-12-21'), null);
});

test('weekText lists the week by day, for everyone or one person', () => {
  const people = [{ id: 'm1', name: 'Ama' }, { id: 'm2', name: 'Kofi' }];
  const week = { weekStart: '2026-12-21', assignments: [
    { id: 'a', choreId: 'c1', day: 2, memberId: 'm2', done: false },
    { id: 'b', choreId: 'c1', day: 0, memberId: 'm1', done: true },
    { id: 'c', choreId: 'c2', day: 0, memberId: null, done: false },
    { id: 'd', choreId: 'gone', day: 1, memberId: 'm1', done: false },
  ] };
  assert.equal(weekText(people, chores, week, { weekLabel: 'December 21, 2026' }),
    'Chores, week of December 21, 2026\n\nMon\n- Ama: Dishes (15 min) - done\n- Needs a helper: Trash (5 min)\n\nWed\n- Kofi: Dishes (15 min)');
  assert.equal(weekText(people, chores, week, { memberId: 'm2' }), 'Chores for Kofi, week of 2026-12-21\n\nWed\n- Dishes (15 min)');
  assert.equal(weekText(people, chores, { weekStart: '2026-12-21', assignments: [] }), '');
  assert.equal(weekText(people, chores, null), '');
});

test('openOnDay lists open chores that have a person, for everyone or one person', () => {
  const list = [
    { id: 'a@0', day: 0, memberId: 'x', done: false },
    { id: 'b@0', day: 0, memberId: 'y', done: false },
    { id: 'c@0', day: 0, memberId: 'x', done: true },
    { id: 'd@0', day: 0, memberId: null, done: false },
    { id: 'a@1', day: 1, memberId: 'x', done: false },
  ];
  assert.deepEqual(openOnDay(list, 0), ['a@0', 'b@0']);
  assert.deepEqual(openOnDay(list, 0, 'x'), ['a@0']);
  assert.deepEqual(openOnDay(undefined, 0), []);
});
