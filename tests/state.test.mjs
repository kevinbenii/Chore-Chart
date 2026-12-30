import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeState, sanitizeMember, editMember, withoutMember, withoutChore, sanitizeChore, editChore, cleanText, migrateLegacy, parseImport, exportPayload,
  householdSignature, mondayOf, addDays, LIMITS, MAX_IMPORT_BYTES,
} from '../src/state.js';
import { planWeek } from '../src/planner.js';

test('cleanText strips control and bidi characters and caps length', () => {
  assert.equal(cleanText('  a\u0000b‮c d  '), 'abcd');
  assert.equal(cleanText('x'.repeat(500)).length, LIMITS.nameLength);
  assert.equal(cleanText(42), '');
});

test('members: invalid input is rejected, defaults are filled', () => {
  assert.equal(sanitizeMember({ name: '', age: 10 }), null);
  assert.equal(sanitizeMember({ name: 'A', age: 1 }), null);
  assert.equal(sanitizeMember({ name: 'A', age: 9.5 }), null);
  assert.equal(sanitizeMember({ name: 'A', age: '10; DROP' }), null);
  const m = sanitizeMember({ name: 'A', age: 10, id: '../../evil' });
  assert.equal(m.days.length, 7);
  assert.ok(m.minutesPerDay > 0);
  assert.notEqual(m.id, '../../evil');
});

test('chores: out-of-range numbers are rejected', () => {
  assert.equal(sanitizeChore({ name: 'X', minutes: 0, timesPerWeek: 1, minAge: 2 }), null);
  assert.equal(sanitizeChore({ name: 'X', minutes: 10, timesPerWeek: 8, minAge: 2 }), null);
  assert.equal(sanitizeChore({ name: 'X', minutes: 10, timesPerWeek: 1, minAge: 30 }), null);
  assert.ok(sanitizeChore({ name: 'X', minutes: 10, timesPerWeek: 1, minAge: 2 }));
});

test('state: limits are enforced and duplicates dropped', () => {
  const members = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, name: `M${i}`, age: 20 }));
  const state = sanitizeState({ members: [...members, members[0]], chores: 'nope', plan: { weekStart: 'bad' } });
  assert.equal(state.members.length, LIMITS.members);
  assert.deepEqual(state.chores, []);
  assert.equal(state.plan, null);
  assert.deepEqual(sanitizeState(null).members, []);
  assert.deepEqual(sanitizeState('x').members, []);
});

test('state: plan assignments pointing at removed people or chores are cleaned', () => {
  const raw = {
    members: [{ id: 'a', name: 'A', age: 30 }],
    chores: [{ id: 'c', name: 'C', minutes: 5, timesPerWeek: 7, minAge: 2 }],
  };
  const state = sanitizeState(raw);
  const plan = planWeek(state.members, state.chores);
  plan.push({ id: 'ghost@1', choreId: 'ghost', day: 1, memberId: 'a' });
  plan.push({ id: 'c@9', choreId: 'c', day: 9, memberId: 'a' });
  const cleaned = sanitizeState({ ...raw, members: [], plan: { weekStart: '2026-12-07', assignments: plan } });
  assert.equal(cleaned.plan.assignments.length, 7);
  assert.ok(cleaned.plan.assignments.every((a) => a.memberId === null));
});

test('legacy charts from the original generator migrate to members', () => {
  const legacy = JSON.stringify([{ name: 'Ava', age: 7, chores: [] }, { name: '<b>x</b>', age: 'old' }]);
  const members = migrateLegacy(legacy);
  assert.equal(members.length, 1);
  assert.equal(members[0].name, 'Ava');
  assert.deepEqual(migrateLegacy('{not json'), []);
});

test('import: round trip works, junk is refused', () => {
  const state = sanitizeState({ members: [{ id: 'a', name: 'A', age: 30 }], chores: [] });
  const back = parseImport(exportPayload(state));
  assert.equal(back.members[0].name, 'A');
  assert.throws(() => parseImport('{'), /not valid JSON/);
  assert.throws(() => parseImport(JSON.stringify({ app: 'other' })), /not exported/);
  assert.throws(() => parseImport('x'.repeat(MAX_IMPORT_BYTES + 1)), /too large/);
  assert.throws(() => parseImport(JSON.stringify({ app: 'intelligent-chore-planning', data: {} })), /no household/);
  assert.doesNotThrow(() => parseImport(JSON.stringify({ app: 'intelligent-chore-planning', data: { members: [{ name: 'A', age: 5, __proto__: { polluted: 1 } }] } })));
  assert.equal({}.polluted, undefined);
});

test('signature changes when the household changes', () => {
  const a = sanitizeState({ members: [{ id: 'a', name: 'A', age: 30 }] });
  const b = sanitizeState({ members: [{ id: 'a', name: 'A', age: 31 }] });
  assert.notEqual(householdSignature(a), householdSignature(b));
});

test('week helpers', () => {
  assert.equal(mondayOf(new Date(2026, 11, 9)), '2026-12-07');
  assert.equal(mondayOf(new Date(2026, 11, 13)), '2026-12-07');
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
});

test('signature ignores key order and names', () => {
  const a = { members: [{ id: 'a', name: 'A', age: 30, minutesPerDay: 60, days: new Array(7).fill(true) }], chores: [{ id: 'c', name: 'C', minutes: 5, timesPerWeek: 1, minAge: 2 }] };
  const b = { chores: [{ minAge: 2, timesPerWeek: 1, minutes: 5, name: 'Renamed', id: 'c' }], members: [{ days: new Array(7).fill(true), minutesPerDay: 60, age: 30, name: 'B', id: 'a' }] };
  assert.equal(householdSignature(a), householdSignature(b));
});

test('member "rather not" lists are cleaned and pruned to existing chores', async () => {
  const { sanitizeState, householdSignature } = await import('../src/state.js');
  const s = sanitizeState({
    members: [{ id: 'm1', name: 'Ava', age: 10, avoid: ['c1', 'c1', 'gone', '<script>', 42, 'c2'] }, { id: 'm2', name: 'Ben', age: 12, avoid: 'c1' }],
    chores: [{ id: 'c1', name: 'Dishes', minutes: 10, timesPerWeek: 2, minAge: 5 }, { id: 'c2', name: 'Trash', minutes: 5, timesPerWeek: 1, minAge: 5 }],
  });
  assert.deepEqual(s.members[0].avoid, ['c1', 'c2']);
  assert.deepEqual(s.members[1].avoid, []);
  const changed = structuredClone(s);
  changed.members[1].avoid = ['c2'];
  assert.notEqual(householdSignature(s), householdSignature(changed), 'changing a preference marks the plan out of date');
});

test('past weeks: bad rows, unknown people and extra weeks are dropped', () => {
  const members = [{ id: 'm1', name: 'Ama', age: 10 }];
  const good = { memberId: 'm1', points: 3, possible: 5 };
  const clean = (past) => sanitizeState({ members, past }).past;
  assert.deepEqual(clean([{ weekStart: '2026-12-14', rows: [good, good, { ...good, memberId: 'gone' }] }]), [{ weekStart: '2026-12-14', rows: [good] }]);
  assert.deepEqual(clean([null, { weekStart: 'x', rows: [good] }, { weekStart: '2026-12-14', rows: [{ ...good, points: 9 }] }, { weekStart: '2026-12-14', rows: [{ ...good, points: '<b>' }] }]), []);
  assert.deepEqual(clean('nope'), []);
  const many = Array.from({ length: 20 }, (_, i) => ({ weekStart: addDays('2026-01-05', 7 * i), rows: [good] }));
  assert.equal(clean(many).length, LIMITS.pastWeeks);
  assert.equal(clean(many).at(-1).weekStart, many.at(-1).weekStart);
});

test('editMember changes age, minutes and days and keeps everything else', () => {
  const m = sanitizeMember({ id: 'leo', name: 'Leo', age: 9, minutesPerDay: 25, avoid: ['dishes'] });
  const days = [true, false, true, false, true, false, false];
  const { member, error } = editMember(m, { age: '10', minutesPerDay: '30', days });
  assert.equal(error, undefined);
  assert.deepEqual(member, { ...m, age: 10, minutesPerDay: 30, days });
  assert.equal(m.age, 9, 'the original is not changed');
  assert.notEqual(householdSignature({ members: [m], chores: [] }), householdSignature({ members: [member], chores: [] }), 'the plan is marked out of date');
});

test('editMember refuses bad input instead of falling back to defaults', () => {
  const m = sanitizeMember({ id: 'leo', name: 'Leo', age: 9 });
  const ok = { age: '9', minutesPerDay: '25', days: m.days };
  for (const bad of [{ age: '' }, { age: '9.5' }, { age: '1' }, { minutesPerDay: '' }, { minutesPerDay: '4' }, { minutesPerDay: '999' }, { days: new Array(7).fill(false) }, { days: null }, { days: [true] }]) {
    const r = editMember(m, { ...ok, ...bad });
    assert.ok(r.error && !r.member, JSON.stringify(bad));
  }
});

test('editChore changes the numbers and keeps the name and id', () => {
  const c = sanitizeChore({ id: 'dishes', name: 'Dishes', minutes: 15, timesPerWeek: 7, minAge: 8 });
  const { chore, error } = editChore(c, { minutes: '20', timesPerWeek: '5', minAge: '10' });
  assert.equal(error, undefined);
  assert.deepEqual(chore, { id: 'dishes', name: 'Dishes', minutes: 20, timesPerWeek: 5, minAge: 10 });
  assert.equal(c.minutes, 15, 'the original is not changed');
  assert.notEqual(householdSignature({ members: [], chores: [c] }), householdSignature({ members: [], chores: [chore] }), 'the plan is marked out of date');
});

test('editChore refuses bad input and names the field', () => {
  const c = sanitizeChore({ id: 'dishes', name: 'Dishes', minutes: 15, timesPerWeek: 7, minAge: 8 });
  const ok = { minutes: '15', timesPerWeek: '7', minAge: '8' };
  for (const [bad, label] of [[{ minutes: '' }, /^Minutes/], [{ minutes: '181' }, /^Minutes/], [{ minutes: '1.5' }, /^Minutes/], [{ timesPerWeek: '0' }, /^Times/], [{ timesPerWeek: '8' }, /^Times/], [{ minAge: 'x' }, /^Minimum age/], [{ minAge: '19' }, /^Minimum age/]]) {
    const r = editChore(c, { ...ok, ...bad });
    assert.match(r.error, label);
    assert.equal(r.chore, undefined);
  }
});

test('renaming keeps the id, preferences and the current plan', () => {
  const m = sanitizeMember({ id: 'leo', name: 'Leo', age: 9, minutesPerDay: 25, avoid: ['dishes'] });
  const c = sanitizeChore({ id: 'dishes', name: 'Dishs', minutes: 15, timesPerWeek: 7, minAge: 8 });
  const { member } = editMember(m, { ...m, name: '  Leon\u0000 ' });
  const { chore } = editChore(c, { ...c, name: 'Dishes' });
  assert.deepEqual(member, { ...m, name: 'Leon' });
  assert.deepEqual(chore, { ...c, name: 'Dishes' });
  assert.equal(householdSignature({ members: [m], chores: [c] }), householdSignature({ members: [member], chores: [chore] }), 'the plan stays up to date');
  assert.match(editMember(m, { ...m, name: '  ' }).error, /name/);
  assert.match(editChore(c, { ...c, name: '' }).error, /name/);
});

test('removing a person or chore leaves the earlier state intact, so it can be put back', () => {
  const before = sanitizeState({
    members: [{ id: 'a', name: 'Ama', age: 30, avoid: ['dish'] }, { id: 'b', name: 'Ben', age: 12 }],
    chores: [{ id: 'dish', name: 'Dishes', minutes: 10, timesPerWeek: 2, minAge: 8 }, { id: 'bins', name: 'Bins', minutes: 5, timesPerWeek: 1, minAge: 8 }],
    plan: { weekStart: '2026-12-28', assignments: [{ choreId: 'dish', day: 1, memberId: 'a', done: true }, { choreId: 'bins', day: 2, memberId: 'b' }] },
    past: [{ weekStart: '2026-12-21', rows: [{ memberId: 'a', points: 2, possible: 4 }] }],
  });
  const copy = JSON.stringify(before);

  const noAma = sanitizeState(withoutMember(before, 'a'));
  assert.deepEqual(noAma.members.map((m) => m.name), ['Ben']);
  assert.equal(noAma.plan.assignments[0].memberId, null);
  assert.equal(noAma.past.length, 0);
  noAma.plan.assignments[0].done = false; // later edits must not reach the earlier state

  const noDishes = sanitizeState(withoutChore(before, 'dish'));
  assert.deepEqual(noDishes.chores.map((c) => c.name), ['Bins']);
  assert.deepEqual(noDishes.members[0].avoid, []);
  assert.equal(noDishes.plan.assignments.length, 1);

  assert.equal(JSON.stringify(before), copy);
});

test('chores: set days are cleaned, decide the times per week and survive export', () => {
  const base = { id: 'c', name: 'Trash', minutes: 10, timesPerWeek: 5, minAge: 8 };
  const c = sanitizeChore({ ...base, days: [4, 1, 1, 9, '2', null] });
  assert.deepEqual(c.days, [1, 4]);
  assert.equal(c.timesPerWeek, 2);
  assert.ok(!('days' in sanitizeChore({ ...base, days: 'Tue' })));
  assert.deepEqual(parseImport(exportPayload(sanitizeState({ chores: [c] }))).chores, [c]);
  assert.deepEqual(editChore(c, { minutes: 15, timesPerWeek: 7, minAge: 8 }).chore, { ...c, minutes: 15 });
  const cleared = editChore(c, { minutes: 10, timesPerWeek: 3, minAge: 8, days: [] }).chore;
  assert.equal(cleared.timesPerWeek, 3);
  assert.ok(!('days' in cleared));
});

test('signature: set days mark a plan out of date; chores without them are unchanged', () => {
  const chore = { id: 'c', name: 'Trash', minutes: 10, timesPerWeek: 2, minAge: 8 };
  const sig = (c) => householdSignature({ members: [], chores: [c] });
  assert.notEqual(sig(chore), sig({ ...chore, days: [1, 4] }));
  assert.notEqual(sig({ ...chore, days: [0, 4] }), sig({ ...chore, days: [1, 4] }));
  assert.equal(sig(chore), sig({ ...chore, days: [] }));
});
