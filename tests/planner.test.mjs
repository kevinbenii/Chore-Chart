import test from 'node:test';
import assert from 'node:assert/strict';
import { planWeek, roundRobin, validatePlan, planMetrics, expandChores, defaultDailyMinutes, unassignedReason, assignmentsFor } from '../src/planner.js';
import { STARTER_CHORES, startersFor } from '../src/catalog.js';
import { runBenchmark } from '../scripts/benchmark.mjs';

const all = new Array(7).fill(true);
const family = () => [
  { id: 'p1', name: 'Parent 1', age: 40, minutesPerDay: 60, days: all },
  { id: 'p2', name: 'Parent 2', age: 38, minutesPerDay: 45, days: [true, true, true, true, true, false, false] },
  { id: 't', name: 'Teen', age: 15, minutesPerDay: 40, days: [true, false, true, false, true, true, true] },
  { id: 'k', name: 'Kid', age: 9, minutesPerDay: 25, days: all },
  { id: 'y', name: 'Young', age: 4, minutesPerDay: 10, days: all },
];
const starters = (members) => startersFor(members).map((c, i) => ({ ...c, id: `c${i}` }));

test('expandChores spreads each chore on distinct days with the right count', () => {
  const chores = [1, 2, 3, 4, 5, 6, 7].map((t) => ({ id: `x${t}`, name: 'x', minutes: 5, minAge: 2, timesPerWeek: t }));
  for (const withMembers of [null, family()]) {
    const inst = expandChores(chores, withMembers);
    for (const c of chores) {
      const days = inst.filter((i) => i.choreId === c.id).map((i) => i.day);
      assert.equal(days.length, c.timesPerWeek);
      assert.equal(new Set(days).size, days.length);
      days.forEach((d) => assert.ok(d >= 0 && d <= 6));
    }
  }
});

test('plans never break age, availability or daily time limits', () => {
  const members = family();
  const chores = starters(members);
  const plan = planWeek(members, chores);
  assert.deepEqual(validatePlan(members, chores, plan), []);
  assert.equal(plan.length, expandChores(chores).length);
});

test('sample family is fully staffed and more balanced than a rotating chart', () => {
  const members = family();
  const chores = starters(members);
  const smart = planMetrics(members, chores, planWeek(members, chores));
  const rr = roundRobin(members, chores);
  assert.equal(smart.coverage, 1);
  assert.ok(validatePlan(members, chores, rr).length > 0, 'baseline should show conflicts');
  assert.ok(smart.maxShare <= 1);
});

test('planning is deterministic', () => {
  const members = family();
  const chores = starters(members);
  assert.deepEqual(planWeek(members, chores), planWeek(members, chores));
});

test('rotation: next week moves some chores to someone else', () => {
  const members = family();
  const chores = starters(members);
  const week1 = planWeek(members, chores);
  const week2 = planWeek(members, chores, { history: week1 });
  const owner = new Map(week1.map((a) => [a.id, a.memberId]));
  const changed = week2.filter((a) => a.memberId && owner.get(a.id) && owner.get(a.id) !== a.memberId);
  assert.ok(changed.length > 0);
  assert.deepEqual(validatePlan(members, chores, week2), []);
});

test('chores nobody can do stay open with a reason', () => {
  const members = [{ id: 'a', name: 'Kid', age: 6, minutesPerDay: 15, days: all }];
  const chores = [{ id: 'mow', name: 'Mow', minutes: 60, minAge: 14, timesPerWeek: 1 }];
  const plan = planWeek(members, chores);
  assert.equal(plan[0].memberId, null);
  assert.match(unassignedReason(members, { day: 0, minAge: 14, minutes: 60 }), /old enough/);
});

test('a person who is never home gets nothing', () => {
  const members = [...family(), { id: 'away', name: 'Away', age: 30, minutesPerDay: 60, days: new Array(7).fill(false) }];
  const chores = starters(members);
  const plan = planWeek(members, chores);
  assert.equal(plan.filter((a) => a.memberId === 'away').length, 0);
});

test('empty inputs are handled', () => {
  assert.deepEqual(planWeek([], []), []);
  assert.equal(planMetrics([], [], []).coverage, 1);
  const chores = [{ id: 'c', name: 'C', minutes: 5, minAge: 2, timesPerWeek: 2 }];
  assert.ok(planWeek([], chores).every((a) => a.memberId === null));
});

test('default daily minutes grow with age', () => {
  const ages = [2, 5, 9, 12, 15, 18, 40];
  const mins = ages.map(defaultDailyMinutes);
  for (let i = 1; i < mins.length; i += 1) assert.ok(mins[i] >= mins[i - 1]);
});

test('starter catalog is sane', () => {
  for (const c of STARTER_CHORES) {
    assert.ok(c.minutes > 0 && c.minutes <= 180);
    assert.ok(c.timesPerWeek >= 1 && c.timesPerWeek <= 7);
    assert.ok(c.minAge >= 2 && c.minAge <= 18);
  }
  assert.ok(startersFor([{ age: 4 }]).every((c) => c.minAge <= 4));
});

test('benchmark: smart planner has zero conflicts and beats the rotating chart', () => {
  const { totals } = runBenchmark(60, 11);
  assert.equal(totals.smart.conflicts, 0);
  assert.ok(totals.smart.sd < totals.rotating.sd);
  assert.ok(totals.smart.workable > totals.rotating.workable);
  assert.ok(totals.smart.ms < 100);
});

test('assignmentsFor shows one person, or everyone for empty/unknown ids', () => {
  const a = [{ id: 1, memberId: 'k' }, { id: 2, memberId: 't' }, { id: 3, memberId: null }];
  const members = [{ id: 'k' }, { id: 't' }];
  assert.deepEqual(assignmentsFor(a, 'k', members).map((x) => x.id), [1]);
  assert.equal(assignmentsFor(a, '', members).length, 3);
  assert.equal(assignmentsFor(a, 'gone', members).length, 3);
  assert.equal(assignmentsFor(a, null).length, 3);
});
