import test from 'node:test';
import assert from 'node:assert/strict';
import { planWeek, suggestFix } from '../src/planner.js';

const all = new Array(7).fill(true);
const person = (id, extra = {}) => ({ id, name: id, age: 12, minutesPerDay: 20, days: all, avoid: [], ...extra });
const chore = (id, minutes, minAge = 5, timesPerWeek = 7) => ({ id, name: id, minutes, timesPerWeek, minAge });
const openCount = (members, chores) => planWeek(members, chores).filter((a) => !a.memberId).length;

test('no suggestion when every chore has a helper or nobody is old enough', () => {
  assert.equal(suggestFix([person('ava')], [chore('dishes', 10)]), null);
  assert.equal(suggestFix([person('ava')], [chore('mow', 10, 16)]), null);
  assert.equal(suggestFix([], [chore('dishes', 10)]), null);
});

test('suggests the fewest extra minutes, and the change works when planned again', () => {
  const members = [person('ava'), person('ben', { minutesPerDay: 25 })];
  const chores = [chore('vacuum', 28)];
  const fix = suggestFix(members, chores);
  assert.deepEqual(fix, { memberId: 'ben', minutesPerDay: 30, openBefore: 7, openAfter: 0 });
  assert.equal(openCount([members[0], { ...members[1], minutesPerDay: 30 }], chores), 0);
});

test('suggests an extra day when time is not the problem', () => {
  const ava = person('ava', { days: all.map((_, d) => d !== 3) });
  assert.deepEqual(suggestFix([ava], [chore('dishes', 10)]), { memberId: 'ava', day: 3, openBefore: 1, openAfter: 0 });
});

test('reports a partial fix, stays under the daily maximum and leaves its input alone', () => {
  const members = [person('ava', { days: all.map((_, d) => d < 5) })];
  const before = structuredClone(members);
  const fix = suggestFix(members, [chore('dishes', 10)]);
  assert.equal(fix.openBefore, 2);
  assert.equal(fix.openAfter, 1);
  assert.deepEqual(members, before);
  assert.equal(suggestFix([person('ava')], [chore('paint', 60)], { maxMinutes: 45 }), null);
});
