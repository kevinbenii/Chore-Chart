import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeShare, decodeShare, shareItems, SHARE_PREFIX, MAX_SHARE_CHARS, MAX_SHARE_ITEMS, toIcs, rowsToItems } from '../src/share.js';

const plan = {
  assignments: [
    { id: 'a1', choreId: 'c2', day: 3, memberId: 'm1', done: true },
    { id: 'a2', choreId: 'c1', day: 0, memberId: 'm1', done: false },
    { id: 'a3', choreId: 'c1', day: 1, memberId: 'm2', done: false },
    { id: 'a4', choreId: 'gone', day: 2, memberId: 'm1', done: false },
  ],
};
const chores = [{ id: 'c1', name: 'Feed the dog', minutes: 5 }, { id: 'c2', name: 'Vacuum', minutes: 20 }];

test('shareItems lists one person, in day order, skipping deleted chores', () => {
  assert.deepEqual(shareItems(plan, chores, 'm1'), [[0, 'Feed the dog', 5, 0], [3, 'Vacuum', 20, 1]]);
});

test('a link round-trips, including non-English names', () => {
  const items = shareItems(plan, chores, 'm1');
  const hash = encodeShare({ name: 'Ama Élodie', weekStart: '2026-12-07', items });
  assert.ok(hash.startsWith(SHARE_PREFIX));
  assert.match(hash.slice(SHARE_PREFIX.length), /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeShare(hash), {
    name: 'Ama Élodie',
    weekStart: '2026-12-07',
    items: [{ day: 0, chore: 'Feed the dog', minutes: 5, done: false }, { day: 3, chore: 'Vacuum', minutes: 20, done: true }],
  });
});

test('garbage and tampered links are rejected', () => {
  for (const bad of [null, '', '#other', '#view=', '#view=%%%', '#view=e30', '#view=' + 'A'.repeat(MAX_SHARE_CHARS)]) {
    assert.equal(decodeShare(bad), null, String(bad).slice(0, 20));
  }
  assert.equal(decodeShare(encodeShare({ name: '', weekStart: '2026-12-07', items: [] })), null);
  assert.equal(decodeShare(encodeShare({ name: 'A', weekStart: '<b>', items: [] })), null);
});

test('bad rows are dropped and text is cleaned', () => {
  const hash = encodeShare({
    name: 'Kid‮  name',
    weekStart: '2026-12-07',
    items: [[9, 'x', 5, 0], [1, '', 5, 0], [1, 'Dishes', 9999, 0], [1, 'Dishes', 1.5, 0], 'row', [2, 'Trash\u0000 out', 10, 'yes']],
  });
  assert.deepEqual(decodeShare(hash), { name: 'Kid name', weekStart: '2026-12-07', items: [{ day: 2, chore: 'Trash out', minutes: 10, done: false }] });
});

test('item count is capped', () => {
  const items = Array.from({ length: 200 }, (_, i) => [i % 7, 'Chore', 5, 0]);
  const decoded = decodeShare(encodeShare({ name: 'A', weekStart: '2026-12-07', items }));
  assert.ok(decoded === null || decoded.items.length <= MAX_SHARE_ITEMS);
});

test('toIcs writes one all-day event per chore with escaped text', () => {
  const ics = toIcs({ name: 'Ama', weekStart: '2026-12-28', items: [
    { day: 0, chore: 'Dishes, pots; pans', minutes: 15, done: false },
    { day: 6, chore: 'Trash\nout', minutes: 5, done: true },
  ] }, new Date('2026-12-15T12:00:00Z'));
  const lines = ics.trim().split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines.at(-1), 'END:VCALENDAR');
  assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 2);
  assert.ok(lines.includes('SUMMARY:Dishes\\, pots\\; pans (15 min)'));
  assert.ok(lines.includes('SUMMARY:Trash out (5 min)'));
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20261228'));
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20270103'), 'Sunday rolls into the next year');
  assert.ok(lines.includes('DTEND;VALUE=DATE:20270104'));
  assert.ok(lines.includes('DTSTAMP:20261215T120000Z'));
});

test('toIcs refuses a bad week start and rowsToItems maps share rows', () => {
  assert.equal(toIcs({ name: 'x', weekStart: 'nope', items: [] }), '');
  assert.deepEqual(rowsToItems([[2, 'Sweep', 10, 1]]), [{ day: 2, chore: 'Sweep', minutes: 10, done: true }]);
});
