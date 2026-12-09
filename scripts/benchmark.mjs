// Benchmark: smart planner vs a classic rotating chore chart on synthetic households.
// Usage: node scripts/benchmark.mjs [households=200] [seed=7]
import { planWeek, roundRobin, validatePlan, planMetrics, defaultDailyMinutes } from '../src/planner.js';
import { startersFor } from '../src/catalog.js';

const households = Number(process.argv[2] || 200);
const seed = Number(process.argv[3] || 7);

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function syntheticHousehold(rand) {
  const adults = rand() < 0.3 ? 1 : 2;
  const kids = 1 + Math.floor(rand() * 4);
  const members = [];
  for (let i = 0; i < adults + kids; i += 1) {
    const age = i < adults ? 25 + Math.floor(rand() * 30) : 3 + Math.floor(rand() * 16);
    const busy = rand(); // some people are around less
    members.push({
      id: `m${i}`,
      name: `Member ${i + 1}`,
      age,
      minutesPerDay: defaultDailyMinutes(age),
      days: Array.from({ length: 7 }, () => rand() > busy * 0.5),
    });
  }
  const chores = startersFor(members).map((c, i) => ({ ...c, id: `c${i}` }));
  return { members, chores };
}

// Slots that can really happen as planned: the person is old enough, home that
// day, and the slot fits inside their daily time limit (earlier slots first).
export function workableSlots(members, chores, assignments) {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const used = new Map();
  let ok = 0;
  for (const a of assignments) {
    if (!a.memberId) continue;
    const m = memberById.get(a.memberId);
    const c = choreById.get(a.choreId);
    if (m.age < c.minAge || !m.days[a.day]) continue;
    const key = `${m.id}|${a.day}`;
    const after = (used.get(key) || 0) + c.minutes;
    if (after > m.minutesPerDay) continue;
    used.set(key, after);
    ok += 1;
  }
  return assignments.length ? ok / assignments.length : 1;
}

function sameOwnerRate(prev, next) {
  const owner = new Map(prev.map((a) => [a.id, a.memberId]));
  const staffed = next.filter((a) => a.memberId && owner.get(a.id));
  return staffed.length ? staffed.filter((a) => owner.get(a.id) === a.memberId).length / staffed.length : 0;
}

export function runBenchmark(n = households, s = seed) {
  const rand = mulberry32(s);
  const totals = {
    smart: { workable: 0, conflicts: 0, sd: 0, max: 0, coverage: 0, repeat: 0, ms: 0, conflictWeeks: 0 },
    rotating: { workable: 0, conflicts: 0, sd: 0, max: 0, coverage: 0, repeat: 0, ms: 0, conflictWeeks: 0 },
  };
  let fairerWeeks = 0;
  for (let h = 0; h < n; h += 1) {
    const { members, chores } = syntheticHousehold(rand);
    const t0 = performance.now();
    const week1 = planWeek(members, chores);
    const week2 = planWeek(members, chores, { history: week1 });
    totals.smart.ms += (performance.now() - t0) / 2;
    const rr = roundRobin(members, chores);
    const results = { smart: [week1, week2], rotating: [rr, rr] };
    const sds = {};
    for (const [name, [w1, w2]] of Object.entries(results)) {
      const problems = validatePlan(members, chores, w1).length;
      const m = planMetrics(members, chores, w1);
      const t = totals[name];
      t.conflicts += problems;
      t.conflictWeeks += problems > 0 ? 1 : 0;
      t.sd += m.shareSD;
      t.max += m.maxShare;
      t.coverage += m.coverage;
      t.workable += workableSlots(members, chores, w1);
      t.repeat += name === 'rotating' ? 0 : sameOwnerRate(w1, w2);
      sds[name] = m.shareSD;
    }
    if (sds.smart < sds.rotating) fairerWeeks += 1;
  }
  for (const t of Object.values(totals)) for (const k of Object.keys(t)) t[k] /= n;
  return { n, seed: s, totals, fairerWeeks };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { totals, fairerWeeks, n } = runBenchmark();
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const rows = [
    ['Rule conflicts per week (too young, unavailable, over time limit)', totals.rotating.conflicts.toFixed(1), totals.smart.conflicts.toFixed(1)],
    ['Weeks with at least one conflict', pct(totals.rotating.conflictWeeks), pct(totals.smart.conflictWeeks)],
    ['Load imbalance (SD of share of free time used)', totals.rotating.sd.toFixed(3), totals.smart.sd.toFixed(3)],
    ['Busiest person: share of their free time used', pct(totals.rotating.max), pct(totals.smart.max)],
    ['Chore slots given to someone', pct(totals.rotating.coverage), pct(totals.smart.coverage)],
    ['Chore slots that can really happen as planned', pct(totals.rotating.workable), pct(totals.smart.workable)],
    ['Same person, same chore slot as last week', 'n/a', pct(totals.smart.repeat)],
    ['Plan time (ms)', '<1', totals.smart.ms.toFixed(1)],
  ];
  console.log(`Households: ${n}`);
  console.log('| Metric | Rotating chart | Smart planner |');
  console.log('|---|---|---|');
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
  console.log(`\nSmart planner was fairer in ${fairerWeeks} of ${n} households.`);
}
