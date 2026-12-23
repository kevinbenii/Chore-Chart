import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCover, coverPlan, planWeek, validatePlan } from '../src/planner.js';

const all = new Array(7).fill(true);
const person = (id, extra = {}) => ({ id, name: id, age: 12, minutesPerDay: 30, days: all, avoid: [], ...extra });
const chore = (id, minutes, minAge = 5) => ({ id, name: id, minutes, timesPerWeek: 1, minAge });
const task = (choreId, day, memberId, done = false) => ({ id: `${choreId}@${day}`, choreId, day, memberId, done });

test('cover goes to the person with the lightest day', () => {
  const members = [person('ava'), person('ben'), person('cal')];
  const chores = [chore('dishes', 10), chore('trash', 5)];
  const plan = [task('dishes', 0, 'ava'), task('trash', 0, 'ben')];
  assert.deepEqual(coverPlan(members, chores, plan, 'ava', 0), [{ id: 'dishes@0', choreId: 'dishes', memberId: 'cal' }]);
});

test('cover respects age, days, time limits and "rather not"', () => {
  const chores = [chore('mow', 20, 14), chore('trash', 15)];
  const plan = [task('mow', 2, 'ava'), task('trash', 2, 'ava')];
  const away = person('ben', { age: 16, days: all.map((_, d) => d !== 2) });
  assert.deepEqual(coverPlan([person('ava'), away, person('cal')], chores, plan, 'ava', 2).map((c) => c.memberId), [null, 'cal']);
  assert.deepEqual(coverPlan([person('ava'), person('cal', { minutesPerDay: 10 })], chores, plan, 'ava', 2).map((c) => c.memberId), [null, null]);
  const picky = [person('ava'), person('ben', { avoid: ['trash'] }), person('cal', { minutesPerDay: 16 })];
  assert.equal(coverPlan(picky, chores, plan, 'ava', 2).find((c) => c.choreId === 'trash').memberId, 'cal');
});

test('several covered chores never overload one helper', () => {
  const chores = [chore('a', 20), chore('b', 20)];
  const plan = [task('a', 1, 'ava'), task('b', 1, 'ava')];
  assert.deepEqual(coverPlan([person('ava'), person('ben')], chores, plan, 'ava', 1).map((c) => c.memberId), ['ben', null]);
});

test('finished chores and other days stay put, and the result is a valid plan', () => {
  const members = [person('ava'), person('ben', { minutesPerDay: 60 }), person('cal')];
  const chores = [chore('a', 10), chore('b', 5), { ...chore('c', 10), timesPerWeek: 7 }];
  const plan = planWeek(members, chores);
  plan.push(task('done', 3, 'ava', true));
  const before = structuredClone(plan);
  const cover = coverPlan(members, chores, plan, 'ava', 3);
  const r = applyCover(plan, cover);
  assert.equal(r.covered + r.open, cover.length);
  const moved = new Set(cover.map((c) => c.id));
  plan.forEach((a, i) => { if (!moved.has(a.id)) assert.deepEqual(a, before[i]); });
  assert.equal(plan.filter((a) => a.memberId === 'ava' && a.day === 3 && !a.done).length, 0);
  assert.deepEqual(validatePlan(members, chores, plan.filter((a) => a.choreId !== 'done')), []);
});

test('unknown people or empty days give no cover', () => {
  assert.deepEqual(coverPlan([person('ava')], [chore('a', 5)], [task('a', 0, 'ava')], 'zoe', 0), []);
  assert.deepEqual(coverPlan([person('ava')], [chore('a', 5)], [task('a', 0, 'ava')], 'ava', 4), []);
});
