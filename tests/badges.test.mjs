import test from 'node:test';
import assert from 'node:assert/strict';
import { BADGES, badgesFor, rewardStats } from '../src/planner.js';

const earned = (stats) => badgesFor(stats).filter((b) => b.earned).map((b) => b.id);

test('badgesFor returns every badge in a fixed order', () => {
  const all = badgesFor({ points: 0, possible: 10, best: 0 });
  assert.deepEqual(all.map((b) => b.id), BADGES.map((b) => b.id));
  assert.ok(all.every((b) => b.earned === false && b.label && b.hint));
});

test('badges unlock at first chore, half points, 3-day streak and full week', () => {
  assert.deepEqual(earned({ points: 1, possible: 10, best: 1 }), ['first']);
  assert.deepEqual(earned({ points: 5, possible: 10, best: 2 }), ['first', 'half']);
  assert.deepEqual(earned({ points: 6, possible: 10, best: 3 }), ['first', 'half', 'streak3']);
  assert.deepEqual(earned({ points: 10, possible: 10, best: 7 }), ['first', 'half', 'streak3', 'full']);
});

test('no chores or junk stats earn nothing', () => {
  assert.deepEqual(earned({ points: 0, possible: 0, best: 0 }), []);
  assert.deepEqual(earned(null), []);
  assert.deepEqual(earned({ points: 'x', possible: {}, best: NaN }), []);
});

test('badges follow rewardStats for a real week', () => {
  const chores = [{ id: 'c', name: 'Dishes', minutes: 10 }];
  const assignments = [0, 1, 2, 3].map((day) => ({ id: `a${day}`, choreId: 'c', day, memberId: 'm', done: day < 3 }));
  assert.deepEqual(earned(rewardStats('m', chores, assignments)), ['first', 'half', 'streak3']);
});
