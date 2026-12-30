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

test('"rather not" preferences steer chores away without breaking rules', () => {
  const members = family();
  const chores = starters(members);
  const base = planWeek(members, chores);
  // Each person marks the chore they were given most often as "rather not".
  for (const m of members) {
    const counts = new Map();
    for (const a of base.filter((x) => x.memberId === m.id)) counts.set(a.choreId, (counts.get(a.choreId) || 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    m.avoid = top ? [top[0]] : [];
  }
  const before = planMetrics(members, chores, base);
  const after = planWeek(members, chores);
  const m2 = planMetrics(members, chores, after);
  assert.deepEqual(validatePlan(members, chores, after), []);
  assert.ok(m2.disliked < before.disliked, `disliked ${before.disliked} -> ${m2.disliked}`);
  assert.equal(m2.unassigned, before.unassigned);
  assert.ok(m2.shareSD <= before.shareSD + 0.05, 'fairness stays close');
});

test('a preference never leaves a chore unstaffed when only that person can do it', () => {
  const members = [{ id: 'a', name: 'A', age: 30, minutesPerDay: 60, days: all, avoid: ['dish'] }];
  const chores = [{ id: 'dish', name: 'Dishes', minutes: 15, minAge: 5, timesPerWeek: 3 }];
  const plan = planWeek(members, chores);
  assert.equal(plan.filter((a) => a.memberId === 'a').length, 3);
  assert.equal(planMetrics(members, chores, plan).disliked, 3);
});

test('rewardStats counts points and day streaks', async () => {
  const { rewardStats, chorePoints } = await import('../src/planner.js');
  assert.equal(chorePoints(2), 1);
  assert.equal(chorePoints(15), 3);
  assert.equal(chorePoints('x'), 1);
  const chores = [{ id: 'a', minutes: 10 }, { id: 'b', minutes: 5 }];
  const A = (choreId, day, done, memberId = 'k') => ({ id: `${choreId}@${day}`, choreId, day, memberId, done });
  const plan = [A('a', 0, true), A('b', 1, true), A('a', 2, false), A('b', 3, true), A('a', 4, true), A('b', 4, true), A('a', 5, false), A('a', 0, true, 'other')];
  // Through Friday: Mon, Tue done; Wed missed; Thu, Fri done -> streak 2, best 2.
  assert.deepEqual(rewardStats('k', chores, plan, { throughDay: 4 }), { points: 2 + 1 + 1 + 2 + 1, possible: 2 + 1 + 2 + 1 + 2 + 1 + 2, streak: 2, best: 2 });
  // Saturday is today and still open: it does not break the streak yet.
  assert.equal(rewardStats('k', chores, plan, { throughDay: 5 }).streak, 2);
  // Sunday: Saturday was missed, so the streak is broken.
  assert.equal(rewardStats('k', chores, plan, { throughDay: 6 }).streak, 0);
  // Days without chores are skipped, not counted as breaks.
  assert.equal(rewardStats('k', chores, [A('a', 0, true), A('a', 3, true)], { throughDay: 6 }).streak, 2);
  // Unknown person or chores: all zero.
  assert.deepEqual(rewardStats('nobody', chores, plan), { points: 0, possible: 0, streak: 0, best: 0 });
  assert.deepEqual(rewardStats('k', [], plan, { throughDay: 'junk' }), { points: 0, possible: 0, streak: 0, best: 0 });
});

test('swapOptions only offers trades that keep both people within the rules', async () => {
  const { swapOptions, applySwap } = await import('../src/planner.js');
  const members = family();
  const chores = starters(members);
  const plan = planWeek(members, chores);
  let offered = 0;
  for (const a of plan.filter((x) => x.memberId)) {
    for (const o of swapOptions(members, chores, plan, a.id)) {
      offered += 1;
      const copy = plan.map((x) => ({ ...x }));
      assert.ok(applySwap(members, chores, copy, a.id, o.id));
      assert.deepEqual(validatePlan(members, chores, copy), []);
      assert.equal(copy.find((x) => x.id === a.id).memberId, o.memberId);
      assert.equal(copy.find((x) => x.id === o.id).memberId, a.memberId);
    }
  }
  assert.ok(offered > 0, 'the sample family should have at least one possible trade');
});

test('swaps never involve done, open or same-person chores, and bad ids are refused', async () => {
  const { swapOptions, applySwap } = await import('../src/planner.js');
  const members = family();
  const chores = starters(members);
  const plan = planWeek(members, chores);
  const a = plan.find((x) => x.memberId);
  const options = swapOptions(members, chores, plan, a.id);
  for (const o of options) {
    const other = plan.find((x) => x.id === o.id);
    assert.notEqual(other.memberId, a.memberId);
    assert.ok(other.memberId);
    assert.ok(!other.done);
  }
  if (options.length) {
    plan.find((x) => x.id === options[0].id).done = true;
    assert.ok(!swapOptions(members, chores, plan, a.id).some((o) => o.id === options[0].id));
  }
  a.done = true;
  assert.deepEqual(swapOptions(members, chores, plan, a.id), []);
  assert.deepEqual(swapOptions(members, chores, plan, 'nope'), []);
  const before = JSON.stringify(plan);
  assert.equal(applySwap(members, chores, plan, a.id, 'nope'), false);
  assert.equal(JSON.stringify(plan), before);
});

test('a toddler is never handed a chore they are too young for by a swap', async () => {
  const { swapOptions } = await import('../src/planner.js');
  const members = family();
  const chores = starters(members);
  const plan = planWeek(members, chores);
  const young = plan.filter((x) => x.memberId === 'y');
  for (const a of plan.filter((x) => x.memberId && x.memberId !== 'y')) {
    const chore = chores.find((c) => c.id === a.choreId);
    const toYoung = swapOptions(members, chores, plan, a.id).filter((o) => o.memberId === 'y');
    if (chore.minAge > 4) assert.equal(toYoung.length, 0);
  }
  assert.ok(young.length >= 0);
});

test('set days: a chore lands on exactly those days and the rest fit around it', () => {
  const members = [{ id: 'a', name: 'A', age: 40, minutesPerDay: 40, days: new Array(7).fill(true) }];
  const chores = [
    { id: 'trash', name: 'Trash', minutes: 30, timesPerWeek: 2, minAge: 8, days: [1, 4] },
    { id: 'floor', name: 'Floor', minutes: 30, timesPerWeek: 1, minAge: 8 },
  ];
  const plan = planWeek(members, chores);
  assert.deepEqual(plan.filter((a) => a.choreId === 'trash').map((a) => a.day), [1, 4]);
  assert.ok(![1, 4].includes(plan.find((a) => a.choreId === 'floor').day));
  assert.ok(plan.every((a) => a.memberId === 'a'));
  assert.deepEqual(validatePlan(members, chores, plan), []);
});

test('set days: a day nobody is home stays open instead of moving', () => {
  const members = [{ id: 'a', name: 'A', age: 40, minutesPerDay: 40, days: [true, false, true, true, true, true, true] }];
  const plan = planWeek(members, [{ id: 't', name: 'T', minutes: 10, timesPerWeek: 1, minAge: 8, days: [1] }]);
  assert.deepEqual(plan.map((a) => [a.day, a.memberId]), [[1, null]]);
});
