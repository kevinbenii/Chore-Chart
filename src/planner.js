// Intelligent Chore Planning: weekly allocation engine.
// Pure functions only (no DOM, no storage) so the logic is easy to test.

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Weights for the objective the planner minimises.
// Fairness (squared share of each person's available time) dominates;
// variety and week-to-week rotation break ties between fair options.
export const WEIGHTS = Object.freeze({
  variety: 0.01, // per extra repeat of the same chore by the same person this week
  rotation: 0.1, // per chore instance a person also had last week
  preference: 0.15, // per chore instance a person marked "rather not"
});

/** Suggested daily time budget (minutes) for a household member of a given age. */
export function defaultDailyMinutes(age) {
  if (age <= 4) return 10;
  if (age <= 7) return 15;
  if (age <= 10) return 25;
  if (age <= 13) return 35;
  if (age <= 16) return 45;
  if (age <= 18) return 60;
  return 60;
}

function stableHash(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function spreadDays(times, offset) {
  const days = [];
  for (let i = 0; i < times; i += 1) days.push((Math.round((i * 7) / times) + offset) % 7);
  return days;
}

/**
 * Turn each chore into dated instances, spread evenly across the week.
 * Each chore keeps an even rhythm (e.g. 3x/week = every 2-3 days); the starting
 * day is chosen so that work lands on the days the household has the most time.
 * A chore with set days (e.g. trash on Tuesday) always lands on exactly those days.
 * Without members, a stable per-chore offset is used.
 */
export function expandChores(chores, members = null) {
  const dayCapacity = new Array(7).fill(0);
  if (members) {
    for (const m of members) for (let d = 0; d < 7; d += 1) if (m.days[d]) dayCapacity[d] += m.minutesPerDay;
  }
  const useCapacity = dayCapacity.some((c) => c > 0);
  const dayLoad = new Array(7).fill(0);
  const isSet = (c) => Array.isArray(c.days) && c.days.length > 0;
  // Chores with set days go first, so the flexible ones are spread around them.
  const order = [...chores].sort(
    (a, b) => isSet(b) - isSet(a) || b.timesPerWeek * b.minutes - a.timesPerWeek * a.minutes || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const instances = [];
  for (const chore of order) {
    const fixed = isSet(chore);
    const times = Math.min(7, Math.max(1, Math.round(chore.timesPerWeek)));
    let offset = stableHash(chore.id) % 7;
    if (!fixed && useCapacity && times < 7) {
      let best = Infinity;
      for (let k = 0; k < 7; k += 1) {
        const candidate = (stableHash(chore.id) + k) % 7;
        const cost = spreadDays(times, candidate).reduce((sum, d) => {
          const after = (dayLoad[d] + chore.minutes) / Math.max(dayCapacity[d], 1);
          return sum + after * after - (dayLoad[d] / Math.max(dayCapacity[d], 1)) ** 2;
        }, 0);
        if (cost < best - 1e-12) {
          best = cost;
          offset = candidate;
        }
      }
    }
    for (const day of fixed ? chore.days : spreadDays(times, offset)) {
      dayLoad[day] += chore.minutes;
      instances.push({
        id: `${chore.id}@${day}`,
        choreId: chore.id,
        day,
        minutes: chore.minutes,
        minAge: chore.minAge,
      });
    }
  }
  return instances;
}

export function weeklyCapacity(member) {
  return member.days.reduce((sum, available) => sum + (available ? member.minutesPerDay : 0), 0);
}

/** Can this member do this instance at all (ignoring what else they already have)? */
export function isEligible(member, instance) {
  return (
    member.age >= instance.minAge &&
    Boolean(member.days[instance.day]) &&
    member.minutesPerDay >= instance.minutes
  );
}

/** Why nobody could take an instance (for the UI). */
export function unassignedReason(members, instance) {
  if (!members.some((m) => m.age >= instance.minAge)) return 'Nobody in the household is old enough.';
  if (!members.some((m) => m.age >= instance.minAge && m.days[instance.day])) {
    return `Nobody old enough is available on ${DAYS[instance.day]}.`;
  }
  return `Everyone eligible is already at their time limit on ${DAYS[instance.day]}.`;
}

/**
 * Smallest household change that would staff more chores when the plan leaves some without a helper:
 * a few more minutes a day for one person, or one extra day. Each candidate is checked by planning
 * the week again, so a suggestion always works. Returns { memberId, minutesPerDay } or
 * { memberId, day }, with openBefore and openAfter, or null when nothing is open or no single change helps.
 */
export function suggestFix(members, chores, { history = [], maxMinutes = 240, maxTries = 12 } = {}) {
  const openIn = (plan) => plan.filter((a) => !a.memberId);
  const plan = planWeek(members, chores, { history });
  const open = openIn(plan);
  if (!open.length) return null;
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const candidates = new Map();
  for (const a of open) {
    const chore = choreById.get(a.choreId);
    for (const m of members) {
      if (m.age < chore.minAge) continue;
      const busy = plan.reduce((sum, x) => sum + (x.memberId === m.id && x.day === a.day ? choreById.get(x.choreId).minutes : 0), 0);
      const minutesPerDay = Math.ceil((busy + chore.minutes) / 5) * 5;
      if (m.days[a.day]) {
        if (minutesPerDay > m.minutesPerDay && minutesPerDay <= maxMinutes) {
          candidates.set(`${m.id}|m${minutesPerDay}`, { change: { memberId: m.id, minutesPerDay }, cost: minutesPerDay - m.minutesPerDay });
        }
      } else if (chore.minutes <= m.minutesPerDay) {
        // An extra day is a bigger ask than a few minutes, so it counts as a whole day of time.
        candidates.set(`${m.id}|d${a.day}`, { change: { memberId: m.id, day: a.day }, cost: m.minutesPerDay });
      }
    }
  }
  let best = null;
  const ranked = [...candidates].sort(([ka, a], [kb, b]) => a.cost - b.cost || byId(ka, kb)).slice(0, maxTries);
  for (const [, { change }] of ranked) {
    const changed = members.map((m) => {
      if (m.id !== change.memberId) return m;
      return change.minutesPerDay ? { ...m, minutesPerDay: change.minutesPerDay } : { ...m, days: m.days.map((d, i) => d || i === change.day) };
    });
    const openAfter = openIn(planWeek(changed, chores, { history })).length;
    if (openAfter < (best ? best.openAfter : open.length)) best = { ...change, openBefore: open.length, openAfter };
    if (best?.openAfter === 0) break;
  }
  return best;
}

class Ledger {
  constructor(members, history) {
    this.members = new Map(members.map((m) => [m.id, m]));
    this.capacity = new Map(members.map((m) => [m.id, weeklyCapacity(m)]));
    this.load = new Map(members.map((m) => [m.id, 0]));
    this.daily = new Map(members.map((m) => [m.id, new Array(7).fill(0)]));
    this.counts = new Map(); // `${memberId}|${choreId}` -> count this week
    // Soft preferences: chores a member would rather not do. Never a hard rule.
    this.avoid = new Set(
      members.flatMap((m) => (Array.isArray(m.avoid) ? m.avoid : []).map((choreId) => `${m.id}|${choreId}`)),
    );
    this.lastWeek = new Set(
      (history || []).filter((a) => a.memberId).map((a) => `${a.memberId}|${a.choreId}`),
    );
  }

  fits(memberId, instance) {
    const member = this.members.get(memberId);
    return (
      isEligible(member, instance) &&
      this.daily.get(memberId)[instance.day] + instance.minutes <= member.minutesPerDay
    );
  }

  add(memberId, instance, sign = 1) {
    this.load.set(memberId, this.load.get(memberId) + sign * instance.minutes);
    this.daily.get(memberId)[instance.day] += sign * instance.minutes;
    const key = `${memberId}|${instance.choreId}`;
    this.counts.set(key, (this.counts.get(key) || 0) + sign);
  }

  // Objective contribution of one member. Lower is better.
  term(memberId) {
    const capacity = this.capacity.get(memberId);
    const share = capacity > 0 ? this.load.get(memberId) / capacity : 0;
    let penalty = share * share;
    for (const [key, count] of this.counts) {
      if (!key.startsWith(`${memberId}|`) || count <= 0) continue;
      penalty += WEIGHTS.variety * ((count * (count - 1)) / 2);
      if (this.lastWeek.has(key)) penalty += WEIGHTS.rotation * count;
      if (this.avoid.has(key)) penalty += WEIGHTS.preference * count;
    }
    return penalty;
  }

  // Change in objective if `instance` moves from `fromId` (or nobody) to `toId`.
  moveDelta(instance, fromId, toId) {
    const touched = [fromId, toId].filter(Boolean);
    const before = touched.reduce((sum, id) => sum + this.term(id), 0);
    if (fromId) this.add(fromId, instance, -1);
    this.add(toId, instance, 1);
    const after = touched.reduce((sum, id) => sum + this.term(id), 0);
    this.add(toId, instance, -1);
    if (fromId) this.add(fromId, instance, 1);
    return after - before;
  }
}

const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Plan one week.
 * 1. Greedy: hardest-to-staff instances first, each to the eligible person whose
 *    objective rises least.
 * 2. Local search: single moves and same-day swaps while they lower the objective.
 * Hard rules (age, availability, daily time limit) are never broken.
 * Deterministic: the same household always gets the same plan.
 */
export function planWeek(members, chores, { history = [], maxPasses = 40 } = {}) {
  const instances = expandChores(chores, members);
  const ledger = new Ledger(members, history);
  const owner = new Map(); // instance.id -> memberId | null
  const memberIds = members.map((m) => m.id).sort(byId);

  const eligibleCount = new Map(
    instances.map((inst) => [inst.id, members.filter((m) => isEligible(m, inst)).length]),
  );
  const ordered = [...instances].sort(
    (a, b) =>
      eligibleCount.get(a.id) - eligibleCount.get(b.id) || b.minutes - a.minutes || byId(a.id, b.id),
  );

  const tryAssign = (inst) => {
    let best = null;
    let bestDelta = Infinity;
    for (const id of memberIds) {
      if (!ledger.fits(id, inst)) continue;
      const delta = ledger.moveDelta(inst, null, id);
      if (delta < bestDelta - 1e-12) {
        bestDelta = delta;
        best = id;
      }
    }
    if (best) ledger.add(best, inst);
    owner.set(inst.id, best);
    return best;
  };

  for (const inst of ordered) tryAssign(inst);

  // Local search.
  const byDay = Array.from({ length: 7 }, (_, d) => ordered.filter((i) => i.day === d));
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;

    for (const inst of ordered) {
      const from = owner.get(inst.id);
      if (!from) continue;
      ledger.add(from, inst, -1);
      let best = from;
      let bestDelta = 0;
      const base = ledger.moveDelta(inst, null, from);
      for (const id of memberIds) {
        if (id === from || !ledger.fits(id, inst)) continue;
        const delta = ledger.moveDelta(inst, null, id) - base;
        if (delta < bestDelta - 1e-9) {
          bestDelta = delta;
          best = id;
        }
      }
      ledger.add(best, inst);
      if (best !== from) {
        owner.set(inst.id, best);
        improved = true;
      }
    }

    for (const dayList of byDay) {
      for (let i = 0; i < dayList.length; i += 1) {
        for (let j = i + 1; j < dayList.length; j += 1) {
          const a = dayList[i];
          const b = dayList[j];
          const ma = owner.get(a.id);
          const mb = owner.get(b.id);
          if (!ma || !mb || ma === mb) continue;
          const before = ledger.term(ma) + ledger.term(mb);
          ledger.add(ma, a, -1);
          ledger.add(mb, b, -1);
          if (ledger.fits(mb, a) && ledger.fits(ma, b)) {
            ledger.add(mb, a);
            ledger.add(ma, b);
            const after = ledger.term(ma) + ledger.term(mb);
            if (after < before - 1e-9) {
              owner.set(a.id, mb);
              owner.set(b.id, ma);
              improved = true;
              continue;
            }
            ledger.add(mb, a, -1);
            ledger.add(ma, b, -1);
          }
          ledger.add(ma, a);
          ledger.add(mb, b);
        }
      }
    }

    // Moves may have freed time for instances nobody could take before.
    for (const inst of ordered) {
      if (!owner.get(inst.id) && tryAssign(inst)) improved = true;
    }

    if (!improved) break;
  }

  const assignments = instances
    .map((inst) => ({ id: inst.id, choreId: inst.choreId, day: inst.day, memberId: owner.get(inst.id) || null, done: false }))
    .sort((a, b) => a.day - b.day || byId(a.choreId, b.choreId));
  return assignments;
}

/**
 * Baseline: a classic rotating chore chart. Each chore instance goes to the next
 * person old enough for it, ignoring availability and time limits.
 */
export function roundRobin(members, chores) {
  const instances = expandChores(chores, members).sort((a, b) => a.day - b.day || byId(a.choreId, b.choreId));
  let pointer = 0;
  return instances.map((inst) => {
    let memberId = null;
    for (let k = 0; k < members.length; k += 1) {
      const m = members[(pointer + k) % members.length];
      if (m.age >= inst.minAge) {
        memberId = m.id;
        pointer = (pointer + k + 1) % members.length;
        break;
      }
    }
    return { id: inst.id, choreId: inst.choreId, day: inst.day, memberId, done: false };
  });
}

/** Independent check of the hard rules. Returns a list of human-readable problems. */
export function validatePlan(members, chores, assignments) {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const daily = new Map();
  const problems = [];
  for (const a of assignments) {
    if (!a.memberId) continue;
    const m = memberById.get(a.memberId);
    const c = choreById.get(a.choreId);
    if (!m || !c) {
      problems.push(`Unknown member or chore in ${a.id}`);
      continue;
    }
    if (m.age < c.minAge) problems.push(`${m.name} is too young for ${c.name}`);
    if (!m.days[a.day]) problems.push(`${m.name} is not available on ${DAYS[a.day]}`);
    const key = `${m.id}|${a.day}`;
    daily.set(key, (daily.get(key) || 0) + c.minutes);
  }
  for (const [key, minutes] of daily) {
    const [id, day] = key.split('|');
    const m = memberById.get(id);
    if (minutes > m.minutesPerDay) {
      problems.push(`${m.name} has ${minutes} min on ${DAYS[Number(day)]} (limit ${m.minutesPerDay})`);
    }
  }
  return problems;
}

/** Summary numbers for the dashboard and the benchmark. */
export function planMetrics(members, chores, assignments) {
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const perMember = members.map((m) => {
    const mine = assignments.filter((a) => a.memberId === m.id && choreById.has(a.choreId));
    const assigned = mine.reduce((s, a) => s + choreById.get(a.choreId).minutes, 0);
    const done = mine.filter((a) => a.done).reduce((s, a) => s + choreById.get(a.choreId).minutes, 0);
    const capacity = weeklyCapacity(m);
    return {
      memberId: m.id,
      tasks: mine.length,
      assigned,
      done,
      capacity,
      share: capacity > 0 ? assigned / capacity : assigned > 0 ? Infinity : 0,
    };
  });
  const active = perMember.filter((p) => p.capacity > 0);
  const shares = active.map((p) => p.share);
  const mean = shares.length ? shares.reduce((s, x) => s + x, 0) / shares.length : 0;
  const sd = shares.length
    ? Math.sqrt(shares.reduce((s, x) => s + (x - mean) ** 2, 0) / shares.length)
    : 0;
  const avoid = new Set(members.flatMap((m) => (Array.isArray(m.avoid) ? m.avoid : []).map((c) => `${m.id}|${c}`)));
  const total = assignments.length;
  const staffed = assignments.filter((a) => a.memberId).length;
  const doneCount = assignments.filter((a) => a.memberId && a.done).length;
  return {
    perMember,
    shareSD: sd,
    maxShare: shares.length ? Math.max(...shares) : 0,
    coverage: total ? staffed / total : 1,
    completion: staffed ? doneCount / staffed : 0,
    unassigned: total - staffed,
    // Assigned chores that went to someone who marked them "rather not".
    disliked: assignments.filter((a) => a.memberId && avoid.has(`${a.memberId}|${a.choreId}`)).length,
  };
}

/**
 * Trades for one assignment: chores held by someone else that the two people could swap
 * without breaking age, availability or daily time limits. Done chores are never offered.
 * Returns [{ id, memberId }] for the other assignment, sorted by day then chore name.
 */
export function swapOptions(members, chores, assignments, assignmentId) {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const mine = assignments.find((a) => a.id === assignmentId);
  if (!mine || !mine.memberId || mine.done || !memberById.has(mine.memberId) || !choreById.has(mine.choreId)) return [];
  const options = [];
  for (const other of assignments) {
    if (other === mine || other.done || !other.memberId || other.memberId === mine.memberId) continue;
    if (!memberById.has(other.memberId) || !choreById.has(other.choreId)) continue;
    const trial = assignments.map((a) => {
      if (a === mine) return { ...a, memberId: other.memberId };
      if (a === other) return { ...a, memberId: mine.memberId };
      return a;
    });
    const touched = new Set([mine.memberId, other.memberId]);
    const people = members.filter((m) => touched.has(m.id));
    const theirs = trial.filter((a) => touched.has(a.memberId));
    if (validatePlan(people, chores, theirs).length === 0) options.push({ id: other.id, memberId: other.memberId });
  }
  const label = (o) => {
    const a = assignments.find((x) => x.id === o.id);
    return [a.day, choreById.get(a.choreId).name];
  };
  return options.sort((x, y) => {
    const [dx, nx] = label(x);
    const [dy, ny] = label(y);
    return dx - dy || nx.localeCompare(ny);
  });
}

/** Swap the owners of two assignments in place if swapOptions allows it. Returns true on success. */
export function applySwap(members, chores, assignments, assignmentId, otherId) {
  if (!swapOptions(members, chores, assignments, assignmentId).some((o) => o.id === otherId)) return false;
  const a = assignments.find((x) => x.id === assignmentId);
  const b = assignments.find((x) => x.id === otherId);
  [a.memberId, b.memberId] = [b.memberId, a.memberId];
  a.done = false;
  b.done = false;
  return true;
}

/**
 * Cover for someone who is sick or away for a day: who could take each of their open chores.
 * Keeps every age, availability and daily time limit; prefers people who did not mark the chore
 * "rather not", then whoever has the lightest day. memberId is null when nobody can take it.
 */
export function coverPlan(members, chores, assignments, memberId, day) {
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const load = new Map(members.map((m) => [m.id, 0]));
  for (const a of assignments) {
    if (a.day === day && load.has(a.memberId) && choreById.has(a.choreId)) load.set(a.memberId, load.get(a.memberId) + choreById.get(a.choreId).minutes);
  }
  return assignments
    .filter((a) => a.memberId === memberId && a.day === day && !a.done && choreById.has(a.choreId))
    .map((a) => ({ id: a.id, chore: choreById.get(a.choreId) }))
    .sort((x, y) => y.chore.minAge - x.chore.minAge || y.chore.minutes - x.chore.minutes || byId(x.id, y.id))
    .map(({ id, chore }) => {
      const share = (m) => (load.get(m.id) + chore.minutes) / m.minutesPerDay;
      const dislikes = (m) => ((m.avoid || []).includes(chore.id) ? 1 : 0);
      const [helper] = members
        .filter((m) => m.id !== memberId && isEligible(m, { day, minAge: chore.minAge, minutes: chore.minutes }) && share(m) <= 1)
        .sort((x, y) => dislikes(x) - dislikes(y) || share(x) - share(y) || byId(x.id, y.id));
      if (helper) load.set(helper.id, load.get(helper.id) + chore.minutes);
      return { id, choreId: chore.id, memberId: helper ? helper.id : null };
    });
}

/** Apply a cover plan. Returns how many chores found a helper and how many are still open. */
export function applyCover(assignments, cover) {
  const next = new Map(cover.map((c) => [c.id, c.memberId]));
  for (const a of assignments) if (next.has(a.id) && !a.done) a.memberId = next.get(a.id);
  const covered = cover.filter((c) => c.memberId).length;
  return { covered, open: cover.length - covered };
}

/** Assignments to show for one person (or everyone when memberId is empty or unknown). */
export function assignmentsFor(assignments, memberId, members = null) {
  if (!memberId) return assignments;
  if (members && !members.some((m) => m.id === memberId)) return assignments;
  return assignments.filter((a) => a.memberId === memberId);
}

/** Points for one chore: one point per 5 minutes, at least 1. */
export function chorePoints(minutes) {
  return Math.max(1, Math.round((Number(minutes) || 0) / 5));
}

/**
 * Points and streaks for one person, to keep kids motivated.
 * points/possible: done vs assigned chore points this week.
 * streak: days in a row (ending today, or yesterday while today is still open) where every
 * chore the person had was done. Days with no chores for them neither count nor break it.
 * throughDay: last day of the week that has happened (0 = Mon ... 6 = Sun).
 */
export function rewardStats(memberId, chores, assignments, { throughDay = 6 } = {}) {
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const mine = assignments.filter((a) => a.memberId === memberId && choreById.has(a.choreId));
  let points = 0;
  let possible = 0;
  for (const a of mine) {
    const p = chorePoints(choreById.get(a.choreId).minutes);
    possible += p;
    if (a.done) points += p;
  }
  const last = Math.max(0, Math.min(6, Math.floor(Number(throughDay)) || 0));
  const days = [];
  for (let d = 0; d <= last; d += 1) {
    const today = mine.filter((a) => a.day === d);
    if (today.length) days.push({ day: d, complete: today.every((a) => a.done) });
  }
  let best = 0;
  let run = 0;
  for (const d of days) {
    run = d.complete ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let streak = 0;
  let i = days.length - 1;
  if (i >= 0 && days[i].day === last && !days[i].complete) i -= 1; // today is still open
  for (; i >= 0 && days[i].complete; i -= 1) streak += 1;
  return { points, possible, streak, best };
}

/**
 * Badges a person can earn in a week, checked against rewardStats() output.
 * Kept small and positive: each one is a clear, reachable goal for a child.
 */
export const BADGES = Object.freeze([
  Object.freeze({ id: 'first', label: 'First chore', hint: 'Finish any chore' }),
  Object.freeze({ id: 'half', label: 'Halfway', hint: 'Earn half your points' }),
  Object.freeze({ id: 'streak3', label: '3-day streak', hint: 'Finish every chore 3 days in a row' }),
  Object.freeze({ id: 'full', label: 'Full week', hint: 'Finish every chore this week' }),
]);

/** Every badge with earned true/false for one person's stats ({ points, possible, best }). */
export function badgesFor(stats) {
  const points = Number(stats?.points) || 0;
  const possible = Number(stats?.possible) || 0;
  const best = Number(stats?.best) || 0;
  const earned = {
    first: points > 0,
    half: possible > 0 && points * 2 >= possible,
    streak3: best >= 3,
    full: possible > 0 && points >= possible,
  };
  return BADGES.map((b) => ({ ...b, earned: earned[b.id] === true }));
}
