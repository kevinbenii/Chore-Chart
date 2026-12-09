// Starter chores. Minutes and minimum ages are rough household defaults that
// families should adjust; they follow the age guide on the page (AACAP and
// HealthyChildren.org guidance on age-appropriate chores).
export const STARTER_CHORES = Object.freeze([
  { name: 'Put away toys', minutes: 10, minAge: 2, timesPerWeek: 7 },
  { name: 'Set the table', minutes: 5, minAge: 3, timesPerWeek: 7 },
  { name: 'Water plants', minutes: 5, minAge: 3, timesPerWeek: 2 },
  { name: 'Feed pets', minutes: 5, minAge: 5, timesPerWeek: 7 },
  { name: 'Dust living room', minutes: 15, minAge: 5, timesPerWeek: 1 },
  { name: 'Sort recycling', minutes: 10, minAge: 5, timesPerWeek: 1 },
  { name: 'Wipe kitchen counters', minutes: 10, minAge: 6, timesPerWeek: 7 },
  { name: 'Unload dishwasher', minutes: 10, minAge: 8, timesPerWeek: 7 },
  { name: 'Take out trash', minutes: 10, minAge: 8, timesPerWeek: 2 },
  { name: 'Sweep kitchen floor', minutes: 15, minAge: 8, timesPerWeek: 3 },
  { name: 'Wash dishes', minutes: 20, minAge: 11, timesPerWeek: 7 },
  { name: 'Vacuum living room', minutes: 20, minAge: 11, timesPerWeek: 2 },
  { name: 'Clean bathroom', minutes: 30, minAge: 11, timesPerWeek: 1 },
  { name: 'Laundry: wash and fold', minutes: 45, minAge: 14, timesPerWeek: 2 },
  { name: 'Cook dinner', minutes: 45, minAge: 14, timesPerWeek: 3 },
  { name: 'Mow the lawn', minutes: 60, minAge: 14, timesPerWeek: 1 },
  { name: 'Grocery shopping', minutes: 60, minAge: 17, timesPerWeek: 1 },
]);

/** Starter chores that at least one person in the household is old enough to do. */
export function startersFor(members) {
  const oldest = members.reduce((max, m) => Math.max(max, m.age), 0);
  return STARTER_CHORES.filter((c) => c.minAge <= oldest);
}
