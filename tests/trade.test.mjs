import test from 'node:test';
import assert from 'node:assert/strict';
import { planWeek, swapOptions } from '../src/planner.js';
import { startersFor } from '../src/catalog.js';
import { encodeTrade, decodeTrade, tradeRequest, checkTrade, TRADE_PREFIX, MAX_TRADE_CHARS } from '../src/share.js';

const all = new Array(7).fill(true);
const members = [
  { id: 'p1', name: 'Ama', age: 40, minutesPerDay: 60, days: all, avoid: [] },
  { id: 'p2', name: 'Kofi', age: 38, minutesPerDay: 60, days: all, avoid: [] },
  { id: 'k1', name: 'Esi', age: 12, minutesPerDay: 30, days: all, avoid: [] },
];
const chores = startersFor(members).map((c, i) => ({ ...c, id: `c${i}` }));
const fresh = () => ({ weekStart: '2026-12-14', assignments: planWeek(members, chores).map((a) => ({ ...a })) });

function firstTrade(plan) {
  for (const a of plan.assignments.filter((x) => x.memberId)) {
    const o = swapOptions(members, chores, plan.assignments, a.id)[0];
    if (o) return [a.id, o.id];
  }
  return null;
}

test('a valid trade becomes a link that decodes and checks out on the same plan', () => {
  const plan = fresh();
  const pair = firstTrade(plan);
  assert.ok(pair, 'sample plan has a trade');
  const hash = tradeRequest(plan, members, chores, ...pair);
  assert.ok(hash.startsWith(TRADE_PREFIX));
  const req = decodeTrade(hash);
  assert.equal(req.giveId, pair[0]);
  assert.equal(req.takeId, pair[1]);
  assert.deepEqual(checkTrade(req, plan, members, chores), { ok: true });
});

test('requests are refused for another week, a changed plan, or a trade that no longer fits', () => {
  const plan = fresh();
  const req = decodeTrade(tradeRequest(plan, members, chores, ...firstTrade(plan)));
  assert.equal(checkTrade(req, { ...plan, weekStart: '2026-12-21' }, members, chores).ok, false);
  assert.equal(checkTrade(req, null, members, chores).ok, false);
  const moved = { ...plan, assignments: plan.assignments.map((a) => (a.id === req.giveId ? { ...a, memberId: 'zz' } : a)) };
  assert.match(checkTrade(req, moved, members, chores).reason, /changed/);
  const done = { ...plan, assignments: plan.assignments.map((a) => (a.id === req.takeId ? { ...a, done: true } : a)) };
  assert.match(checkTrade(req, done, members, chores).reason, /no longer fits/);
  assert.equal(checkTrade(null, plan, members, chores).ok, false);
});

test('tradeRequest refuses pairs the planner would not allow', () => {
  const plan = fresh();
  const a = plan.assignments.find((x) => x.memberId);
  const same = plan.assignments.find((x) => x !== a && x.memberId === a.memberId);
  assert.equal(tradeRequest(plan, members, chores, a.id, same.id), null);
  assert.equal(tradeRequest(plan, members, chores, a.id, 'nope@1'), null);
  assert.equal(tradeRequest(null, members, chores, a.id, same.id), null);
});

test('decodeTrade rejects tampered, oversized or malformed links', () => {
  const ok = { weekStart: '2026-12-14', giveId: 'c1@0', takeId: 'c2@3', from: 'Ama', to: 'Kofi', give: 'Dishes', take: 'Trash' };
  assert.deepEqual(decodeTrade(encodeTrade(ok)), ok);
  assert.equal(decodeTrade(encodeTrade({ ...ok, giveId: '<img>@1' })), null);
  assert.equal(decodeTrade(encodeTrade({ ...ok, takeId: ok.giveId })), null);
  assert.equal(decodeTrade(encodeTrade({ ...ok, weekStart: 'soon' })), null);
  assert.equal(decodeTrade(encodeTrade({ ...ok, from: '' })), null);
  assert.equal(decodeTrade(TRADE_PREFIX + 'not base64!'), null);
  assert.equal(decodeTrade(TRADE_PREFIX + 'a'.repeat(MAX_TRADE_CHARS)), null);
  assert.equal(decodeTrade('#view=abc'), null);
  assert.equal(decodeTrade(undefined), null);
});
