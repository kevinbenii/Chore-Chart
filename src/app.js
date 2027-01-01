// Household Chore Planner: UI layer.
// All user text is rendered with textContent (never innerHTML).
import { DAYS, planWeek, planMetrics, unassignedReason, isEligible, defaultDailyMinutes, assignmentsFor, rewardStats, badgesFor, swapOptions, applySwap, coverPlan, applyCover, suggestFix } from './planner.js';
import { startersFor } from './catalog.js';
import {
  STORAGE_KEY,
  LEGACY_KEY,
  LIMITS,
  MAX_IMPORT_BYTES,
  emptyState,
  sanitizeState,
  sanitizeMember,
  editChore,
  editMember,
  withoutChore,
  withoutMember,
  sanitizeChore,
  migrateLegacy,
  parseImport,
  exportPayload,
  householdSignature,
  mondayOf,
  addDays,
  newId,
} from './state.js';
import { pointsRows, pointsCsv, parseAllowanceRate, formatMoney, ALLOWANCE_KEY, rewardChart, weekText, todayStatus, openOnDay, recordWeek, pastPoints } from './report.js';
import { SHARE_PREFIX, encodeShare, decodeShare, shareItems, toIcs, rowsToItems, TRADE_PREFIX, decodeTrade, tradeRequest, checkTrade } from './share.js';

const $ = (id) => document.getElementById(id);
const els = {
  memberForm: $('memberForm'),
  memberName: $('memberName'),
  memberAge: $('memberAge'),
  memberMinutes: $('memberMinutes'),
  memberDays: $('memberDays'),
  memberList: $('memberList'),
  choreForm: $('choreForm'),
  choreDays: $('choreDays'),
  choreName: $('choreName'),
  choreMinutes: $('choreMinutes'),
  choreTimes: $('choreTimes'),
  choreMinAge: $('choreMinAge'),
  choreList: $('choreList'),
  starterBtn: $('starterBtn'),
  planBtn: $('planBtn'),
  nextWeekBtn: $('nextWeekBtn'),
  printBtn: $('printBtn'),
  exportBtn: $('exportBtn'),
  importInput: $('importInput'),
  demoBtn: $('demoBtn'),
  resetBtn: $('resetBtn'),
  planOutput: $('planOutput'),
  toast: $('toast'),
};

let state = loadState();
let toastTimer;
let focusMemberId = ''; // per-person view; not saved, so a shared device opens on everyone

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [key, value] of Object.entries(options.attrs || {})) node.setAttribute(key, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

/* ---------- storage ---------- */
function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.length <= MAX_IMPORT_BYTES) return sanitizeState(JSON.parse(saved));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy && legacy.length <= MAX_IMPORT_BYTES) {
      const migrated = emptyState();
      migrated.members = migrateLegacy(legacy);
      return migrated;
    }
  } catch (error) {
    console.error('Could not load the saved plan.', error);
  }
  return emptyState();
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error('Could not save the plan.', error);
    showToast('Your plan could not be saved in this browser.', 'error');
  }
}

function commit(message, type = 'success') {
  state = sanitizeState(state);
  save();
  render();
  if (message) showToast(message, type);
}

/* ---------- toast ---------- */
function hideToast() {
  if (els.toast.matches(':hover') || els.toast.contains(document.activeElement)) {
    toastTimer = window.setTimeout(hideToast, 2000); // still being used
    return;
  }
  els.toast.className = 'toast';
  els.toast.querySelector('button')?.remove();
}

function showToast(message, type = 'info', action = null) {
  window.clearTimeout(toastTimer);
  els.toast.textContent = message;
  if (action) els.toast.append(action);
  els.toast.className = `toast is-visible${type === 'info' ? '' : ` is-${type}`}`;
  toastTimer = window.setTimeout(hideToast, action ? 10000 : 3200);
}

/** Remove a person or chore, with an Undo button that puts the plan, preferences and points back too. */
function removeWithUndo(next, name, event, list) {
  const before = state;
  state = next;
  commit();
  const after = JSON.stringify(state);
  const undo = el('button', { className: 'toast-action', text: 'Undo', attrs: { type: 'button', 'aria-label': `Undo removing ${name}` } });
  undo.addEventListener('click', () => {
    undo.remove();
    if (JSON.stringify(state) !== after) return showToast(`${name} can't be put back because the plan has changed since.`, 'error');
    state = before;
    commit(`${name} is back.`);
    [...list.querySelectorAll('.remove-chart-button')].find((b) => b.getAttribute('aria-label') === `Remove ${name}`)?.focus();
  });
  showToast(`${name} was removed.`, 'success', undo);
  if (event.detail === 0) undo.focus(); // removed with the keyboard: the button that had focus is gone
}

/* ---------- forms ---------- */
function buildDayPicker() {
  DAYS.forEach((day, index) => {
    const id = `day-${index}`;
    const input = el('input', { attrs: { type: 'checkbox', id, value: String(index) } });
    input.checked = true;
    els.memberDays.append(el('label', { className: 'day-option', attrs: { for: id } }, [input, el('span', { text: day })]));
  });
}

function readInt(input) {
  const value = input.value.trim();
  return value === '' ? null : Number(value);
}

function addMember(event) {
  event.preventDefault();
  if (state.members.length >= LIMITS.members) return showToast(`A household can have up to ${LIMITS.members} people.`, 'error');
  const age = readInt(els.memberAge);
  const minutes = readInt(els.memberMinutes);
  const days = [...els.memberDays.querySelectorAll('input')].map((box) => box.checked);
  const member = sanitizeMember({
    id: newId(),
    name: els.memberName.value,
    age,
    minutesPerDay: minutes ?? (Number.isInteger(age) ? defaultDailyMinutes(age) : null),
    days,
  });
  if (!member) {
    showToast('Enter a name and a whole-number age from 2 to 120.', 'error');
    return (els.memberName.value.trim() ? els.memberAge : els.memberName).focus();
  }
  if (minutes !== null && member.minutesPerDay !== minutes) {
    showToast('Minutes per day must be from 5 to 240.', 'error');
    return els.memberMinutes.focus();
  }
  if (!days.some(Boolean)) {
    showToast('Pick at least one day this person is available.', 'error');
    return;
  }
  state.members.push(member);
  els.memberForm.reset();
  els.memberDays.querySelectorAll('input').forEach((box) => (box.checked = true));
  els.memberName.focus();
  commit(`${member.name} was added.`);
}

function addChore(event) {
  event.preventDefault();
  if (state.chores.length >= LIMITS.chores) return showToast(`You can track up to ${LIMITS.chores} chores.`, 'error');
  const chore = sanitizeChore({
    id: newId(),
    name: els.choreName.value,
    minutes: readInt(els.choreMinutes),
    timesPerWeek: readInt(els.choreTimes),
    minAge: readInt(els.choreMinAge),
    days: newChoreDays.days(),
  });
  if (!chore) {
    showToast('Enter a chore name, 1–180 minutes, 1–7 times a week, and a minimum age of 2–18.', 'error');
    return els.choreName.focus();
  }
  state.chores.push(chore);
  els.choreForm.reset();
  newChoreDays.clear();
  els.choreName.focus();
  commit(`${chore.name} was added.`);
}

function addStarters() {
  if (state.members.length === 0) return showToast('Add your household first so the starter list matches their ages.', 'error');
  const existing = new Set(state.chores.map((c) => c.name.toLowerCase()));
  const toAdd = startersFor(state.members).filter((c) => !existing.has(c.name.toLowerCase()));
  const room = LIMITS.chores - state.chores.length;
  toAdd.slice(0, room).forEach((c) => state.chores.push({ ...c, id: newId() }));
  commit(toAdd.length ? `Added ${Math.min(room, toAdd.length)} starter chores.` : 'All starter chores are already on your list.', toAdd.length ? 'success' : 'info');
}

/* ---------- planning ---------- */
function makePlan(weekStart, history) {
  if (state.members.length === 0 || state.chores.length === 0) {
    return showToast('Add at least one person and one chore first.', 'error');
  }
  state = sanitizeState(state);
  state.history = history;
  if (state.plan && state.plan.weekStart !== weekStart) state.past = recordWeek(state.past, state.members, state.chores, state.plan);
  state.plan = {
    weekStart,
    signature: householdSignature(state),
    assignments: planWeek(state.members, state.chores, { history }),
  };
  const open = state.plan.assignments.filter((a) => !a.memberId).length;
  commit(open ? `Plan ready. ${open} chore slot(s) need a helper.` : 'Plan ready. Every chore has a helper.', open ? 'info' : 'success');
}

function planThisWeek() {
  makePlan(mondayOf(), state.plan?.weekStart === mondayOf() ? state.history : state.plan?.assignments || []);
}

function planNextWeek() {
  const base = state.plan?.weekStart || mondayOf();
  makePlan(addDays(base, 7), state.plan?.assignments || []);
}

function loadDemo() {
  if ((state.members.length || state.chores.length) && !window.confirm('Replace your household with the sample family?')) return;
  const all = [true, true, true, true, true, true, true];
  const weekdays = [true, true, true, true, true, false, false];
  const draft = {
    members: [
      { name: 'Jordan (parent)', age: 41, minutesPerDay: 60, days: all },
      { name: 'Sam (parent)', age: 39, minutesPerDay: 45, days: weekdays },
      { name: 'Maya', age: 15, minutesPerDay: 40, days: [true, false, true, false, true, true, true] },
      { name: 'Leo', age: 9, minutesPerDay: 25, days: all },
      { name: 'Zoe', age: 4, minutesPerDay: 10, days: all },
    ],
  };
  state = sanitizeState(draft);
  state.chores = startersFor(state.members).map((c) => ({ ...c, id: newId() }));
  state.plan = null;
  makePlan(mondayOf(), []);
}

function resetAll() {
  if (!window.confirm('Delete your household, chores and plans from this browser?')) return;
  state = emptyState();
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* ignore */
  }
  commit('Everything was cleared.');
}

/* ---------- import / export ---------- */
function exportPlan() {
  const blob = new Blob([exportPayload(state)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { attrs: { href: url, download: `chore-plan-${state.plan?.weekStart || mondayOf()}.json` } });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importPlan() {
  const file = els.importInput.files?.[0];
  els.importInput.value = '';
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) return showToast('That file is too large to be a chore plan.', 'error');
  file.text().then(
    (text) => {
      try {
        const imported = parseImport(text);
        if (!window.confirm('Replace your current household with the imported one?')) return;
        state = imported;
        commit('Plan imported.');
      } catch (error) {
        showToast(error.message, 'error');
      }
    },
    () => showToast('That file could not be read.', 'error'),
  );
}

/* ---------- rendering ---------- */
function removeButton(label, onClick) {
  const button = el('button', { className: 'remove-chart-button', text: 'Remove', attrs: { type: 'button', 'aria-label': label } });
  button.addEventListener('click', onClick);
  return button;
}

/** "Rather not do" checklist for one member. Soft preference: the planner avoids these when it is fair to. */
function preferencePicker(member) {
  const eligible = state.chores.filter((c) => member.age >= c.minAge);
  if (eligible.length === 0) return null;
  const avoid = new Set(member.avoid || []);
  const summary = el('summary', { text: avoid.size ? `Rather not do (${avoid.size})` : 'Rather not do\u2026' });
  const boxes = eligible.map((c) => {
    const box = el('input', { attrs: { type: 'checkbox' } });
    box.checked = avoid.has(c.id);
    box.addEventListener('change', () => {
      const next = new Set(member.avoid || []);
      if (box.checked) next.add(c.id);
      else next.delete(c.id);
      member.avoid = state.chores.map((x) => x.id).filter((id) => next.has(id));
      commit(box.checked ? `${member.name} would rather not do ${c.name}. Re-plan to apply.` : `${member.name} is fine with ${c.name} again. Re-plan to apply.`);
    });
    return el('label', { className: 'pref-option' }, [box, el('span', { text: c.name })]);
  });
  const note = el('p', { className: 'pref-note', text: 'A preference, not a rule: fairness and coverage come first.' });
  const details = el('details', { className: 'pref-picker' }, [summary, el('div', { className: 'pref-options' }, boxes), note]);
  if (openPreference === member.id) details.open = true;
  details.addEventListener('toggle', () => { openPreference = details.open ? member.id : (openPreference === member.id ? null : openPreference); });
  return details;
}
let openPreference = null;

function numberField(label, value, [min, max]) {
  const input = el('input', { attrs: { type: 'number', inputmode: 'numeric', min: String(min), max: String(max), step: '1' } });
  input.value = String(value);
  return { input, node: el('label', { className: 'edit-field' }, [el('span', { text: label }), input]) }
}

function nameField(value) {
  const input = el('input', { attrs: { type: 'text', maxlength: String(LIMITS.nameLength), autocomplete: 'off' } });
  input.value = value;
  return { input, node: el('label', { className: 'edit-field' }, [el('span', { text: 'Name' }), input]) };
}

/** Toast after an edit. A new name shows up right away; anything else needs the week planned again. */
function editedMessage(name, before) {
  return `${name} was updated.${state.plan && householdSignature(state) !== before ? ' Re-plan to apply.' : ''}`;
}

/** Edit a person's name, age, minutes a day and available days without removing them (which would lose their chores and points). */
function memberEditor(member) {
  const name = nameField(member.name);
  const age = numberField('Age', member.age, LIMITS.age);
  const minutes = numberField('Minutes per day', member.minutesPerDay, LIMITS.minutesPerDay);
  const boxes = DAYS.map((day, i) => {
    const box = el('input', { attrs: { type: 'checkbox' } });
    box.checked = member.days[i];
    return { box, node: el('label', { className: 'day-option' }, [box, el('span', { text: day })]) };
  });
  const form = el('form', { className: 'edit-form', attrs: { novalidate: '', 'aria-label': `Edit ${member.name}` } }, [
    el('div', { className: 'edit-fields' }, [name.node, age.node, minutes.node]),
    el('fieldset', { className: 'day-picker' }, [el('legend', { text: 'Days available' }), el('div', { className: 'day-options' }, boxes.map((b) => b.node))]),
    el('button', { className: 'btn btn-small', text: 'Save changes', attrs: { type: 'submit' } }),
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = editMember(member, { name: name.input.value, age: age.input.value.trim(), minutesPerDay: minutes.input.value.trim(), days: boxes.map((b) => b.box.checked) });
    if (result.error) return showToast(result.error, 'error');
    const before = householdSignature(state);
    state.members = state.members.map((m) => (m.id === member.id ? result.member : m));
    openEditor = null;
    commit(editedMessage(result.member.name, before));
    els.memberList.querySelector(`[data-edit="${member.id}"] summary`)?.focus();
  });
  const details = el('details', { className: 'pref-picker', attrs: { 'data-edit': member.id } }, [el('summary', { text: 'Edit name, age, time and days\u2026' }), form]);
  if (openEditor === member.id) details.open = true;
  details.addEventListener('toggle', () => { openEditor = details.open ? member.id : (openEditor === member.id ? null : openEditor); });
  return details;
}
let openEditor = null;

function renderMembers() {
  els.memberList.replaceChildren(
    ...state.members.map((m) => {
      const days = m.days.every(Boolean) ? 'every day' : DAYS.filter((_, i) => m.days[i]).join(', ');
      return el('li', { className: 'entity-item' }, [
        el('div', { className: 'entity-main' }, [
          el('strong', { text: m.name }),
          el('span', { className: 'child-meta', text: ` age ${m.age} \u00b7 ${m.minutesPerDay} min/day \u00b7 ${days}` }),
          memberEditor(m),
          preferencePicker(m),
        ]),
        removeButton(`Remove ${m.name}`, (event) => removeWithUndo(withoutMember(state, m.id), m.name, event, els.memberList)),
      ]);
    }),
  );
}

/** Day tick boxes for a chore. Ticked days decide how many times a week, so the number box follows them. */
function choreDayPicker(timesInput, picked = []) {
  const boxes = DAYS.map((day, i) => {
    const box = el('input', { attrs: { type: 'checkbox' } });
    box.checked = picked.includes(i);
    return { box, node: el('label', { className: 'day-option' }, [box, el('span', { text: day })]) };
  });
  const days = () => boxes.flatMap((b, i) => (b.box.checked ? [i] : []));
  const sync = () => {
    const n = days().length;
    timesInput.disabled = n > 0;
    if (n) timesInput.value = String(n);
  };
  const clear = () => {
    boxes.forEach((b) => (b.box.checked = false));
    timesInput.disabled = false;
  };
  boxes.forEach((b) => b.box.addEventListener('change', sync));
  sync();
  return { nodes: boxes.map((b) => b.node), days, clear };
}

/** Edit a chore's name, length, times per week, minimum age and set days in place; preferences for it are kept. */
function choreEditor(chore) {
  const name = nameField(chore.name);
  const minutes = numberField('Minutes', chore.minutes, LIMITS.choreMinutes);
  const times = numberField('Times per week', chore.timesPerWeek, LIMITS.timesPerWeek);
  const minAge = numberField('Minimum age', chore.minAge, LIMITS.minAge);
  const picker = choreDayPicker(times.input, chore.days);
  const form = el('form', { className: 'edit-form', attrs: { novalidate: '', 'aria-label': `Edit ${chore.name}` } }, [
    el('div', { className: 'edit-fields' }, [name.node, minutes.node, times.node, minAge.node]),
    el('fieldset', { className: 'day-picker' }, [el('legend', { text: 'Only on these days (leave empty to let the planner choose)' }), el('div', { className: 'day-options' }, picker.nodes)]),
    el('button', { className: 'btn btn-small', text: 'Save changes', attrs: { type: 'submit' } }),
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = editChore(chore, { name: name.input.value, minutes: minutes.input.value.trim(), timesPerWeek: times.input.value.trim(), minAge: minAge.input.value.trim(), days: picker.days() });
    if (result.error) return showToast(result.error, 'error');
    const before = householdSignature(state);
    state.chores = state.chores.map((c) => (c.id === chore.id ? result.chore : c));
    openChoreEditor = null;
    commit(editedMessage(result.chore.name, before));
    els.choreList.querySelector(`[data-edit-chore="${chore.id}"] summary`)?.focus();
  });
  const details = el('details', { className: 'pref-picker', attrs: { 'data-edit-chore': chore.id } }, [
    el('summary', { text: 'Edit\u2026', attrs: { 'aria-label': `Edit ${chore.name}` } }), form]);
  if (openChoreEditor === chore.id) details.open = true;
  details.addEventListener('toggle', () => { openChoreEditor = details.open ? chore.id : (openChoreEditor === chore.id ? null : openChoreEditor); });
  return details;
}
let openChoreEditor = null;

/** "Tue, Fri" for a chore with set days, otherwise how often it happens. */
function choreDays(c) {
  return c.days ? c.days.map((d) => DAYS[d]).join(', ') : `${c.timesPerWeek}×/week`;
}

function renderChores() {
  els.choreList.replaceChildren(
    ...state.chores.map((c) =>
      el('li', { className: 'entity-item' }, [
        el('div', { className: 'entity-main' }, [el('strong', { text: c.name }), el('span', { className: 'child-meta', text: ` ${c.minutes} min · ${choreDays(c)} · age ${c.minAge}+` }), choreEditor(c)]),
        removeButton(`Remove ${c.name}`, (event) => removeWithUndo(withoutChore(state, c.id), c.name, event, els.choreList)),
      ]),
    ),
  );
}

/** Tick every open chore of one day at once, with an Undo button that reopens only those. */
function markDayDone(day, event) {
  const ids = new Set(openOnDay(state.plan.assignments, day, focusMemberId));
  const week = state.plan.weekStart;
  const setDone = (done) => state.plan.assignments.forEach((a) => { if (ids.has(a.id) && a.memberId) a.done = done; });
  const label = `${ids.size} chore${ids.size === 1 ? '' : 's'} on ${DAYS[day]}`;
  setDone(true);
  commit();
  const undo = el('button', { className: 'toast-action', text: 'Undo', attrs: { type: 'button', 'aria-label': `Undo marking ${label} as done` } });
  undo.addEventListener('click', () => {
    undo.remove();
    if (state.plan?.weekStart !== week) return showToast('The plan has changed since, so that can\u2019t be undone.', 'error');
    setDone(false);
    commit(`${label} reopened.`);
  });
  showToast(`${label} marked as done.`, 'success', undo);
  if (event.detail === 0) undo.focus(); // used from the keyboard: the button that had focus is gone
}

function formatWeek(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

function canTake(member, assignment, chore) {
  const used = state.plan.assignments
    .filter((a) => a.memberId === member.id && a.day === assignment.day && a.id !== assignment.id)
    .reduce((sum, a) => sum + (choreById().get(a.choreId)?.minutes || 0), 0);
  return isEligible(member, { day: assignment.day, minAge: chore.minAge, minutes: chore.minutes }) && used + chore.minutes <= member.minutesPerDay;
}

let choreCache = null;
function choreById() {
  if (!choreCache || choreCache.source !== state.chores) choreCache = { source: state.chores, map: new Map(state.chores.map((c) => [c.id, c])) };
  return choreCache.map;
}

// Points and streak badge for a member card. Past weeks count every day; this week counts up to today.
function rewardLine(memberId) {
  const week = state.plan.weekStart;
  const thisWeek = mondayOf();
  const throughDay = week === thisWeek ? (new Date().getDay() + 6) % 7 : week < thisWeek ? 6 : -1;
  const r = rewardStats(memberId, state.chores, state.plan.assignments, { throughDay: Math.max(throughDay, 0) });
  if (!r.possible) return null;
  const streak = throughDay < 0 ? '' : r.streak > 0 ? ` \u00b7 ${r.streak}-day streak` : r.best > 0 ? ` \u00b7 best streak ${r.best} day${r.best === 1 ? '' : 's'}` : '';
  const line = el('p', { className: 'member-points', text: `${r.points} of ${r.possible} points${streak}` });
  if (throughDay < 0) return line;
  const earned = badgesFor(r).filter((b) => b.earned);
  if (!earned.length) return line;
  const badges = el('ul', { className: 'member-badges', attrs: { 'aria-label': 'Badges earned this week' } },
    earned.map((b) => el('li', { className: 'member-badge', text: b.label, attrs: { title: b.hint } })));
  return el('div', { className: 'member-reward' }, [line, badges]);
}

function renderSummary(metrics) {
  const memberById = new Map(state.members.map((m) => [m.id, m]));
  const cards = metrics.perMember.filter((p) => !focusMemberId || p.memberId === focusMemberId).map((p) => {
    const m = memberById.get(p.memberId);
    const progress = el('progress', { attrs: { max: String(Math.max(p.assigned, 1)), value: String(p.done), 'aria-label': `${m.name} progress` } });
    const share = p.capacity ? Math.round(p.share * 100) : 0;
    return el('article', { className: 'member-card' }, [
      el('h4', { text: m.name }),
      el('p', { className: 'child-meta', text: `${p.tasks} chores · ${p.assigned} min · ${share}% of free time` }),
      progress,
      el('p', { className: 'member-done', text: `${p.done} of ${p.assigned} min done` }),
      rewardLine(p.memberId),
    ]);
  });
  const stats = el('p', {
    className: 'plan-stats',
    text: `Balance score: ${Math.max(0, Math.round((1 - metrics.shareSD) * 100))}/100 · ${Math.round(metrics.coverage * 100)}% of chore slots have a helper · ${Math.round(metrics.completion * 100)}% done${state.members.some((m) => m.avoid?.length) ? ` \u00b7 ${metrics.disliked} \u201crather not\u201d chore${metrics.disliked === 1 ? '' : 's'} assigned` : ''}`,
  });
  return el('div', {}, [stats, el('div', { className: 'member-grid' }, cards)]);
}

// "Today" strip above the week: done count and what is still open today (for everyone or one person).
function renderToday(day, focus) {
  const t = todayStatus(state.members, state.chores, state.plan.assignments, day, focus?.id || '');
  if (!t) return null;
  const who = focus ? `${focus.name}\u2019s chores today` : 'Today';
  let text;
  if (t.total === 0) text = `${who}: nothing planned.`;
  else if (t.open.length === 0) text = `${who}: all ${t.total} done. Great work!`;
  else {
    const shown = t.open.slice(0, 6).map((o) => (focus ? o.chore : `${o.chore} (${o.who})`));
    const more = t.open.length > shown.length ? ` and ${t.open.length - shown.length} more` : '';
    text = `${who}: ${t.done} of ${t.total} done. Still open: ${shown.join(', ')}${more}.`;
  }
  return el('p', { className: `today-status${t.total > 0 && t.open.length === 0 ? ' is-complete' : ''}`, text, attrs: { id: 'todayStatus' } });
}

// "Sick or away": pick a day, see who would cover each open chore, then hand them over.
function renderCover(member, fromDay) {
  const openOn = (day) => state.plan.assignments.filter((a) => a.memberId === member.id && a.day === day && !a.done).length;
  const days = DAYS.map((name, day) => ({ name, day, open: openOn(day) })).filter((d) => d.day >= fromDay && d.open > 0);
  if (days.length === 0 || state.members.length < 2) return null;
  const select = el('select', { className: 'assign-select', attrs: { id: 'coverDay' } });
  select.append(el('option', { text: 'Pick a day', attrs: { value: '' } }));
  for (const d of days) select.append(el('option', { text: `${d.name} (${d.open} open)`, attrs: { value: String(d.day) } }));
  const preview = el('div', { className: 'cover-preview', attrs: { id: 'coverPreview' } });
  select.addEventListener('change', () => {
    preview.replaceChildren();
    if (select.value === '') return;
    const cover = coverPlan(state.members, state.chores, state.plan.assignments, member.id, Number(select.value));
    const names = new Map(state.members.map((m) => [m.id, m.name]));
    const list = el('ul', {}, cover.map((c) => el('li', { text: `${choreById().get(c.choreId).name}: ${names.get(c.memberId) || 'nobody is free, needs a helper'}` })));
    const go = el('button', { className: 'btn btn-small', text: `${cover.some((c) => c.memberId) ? 'Hand over' : 'Mark as open:'} ${cover.length} chore${cover.length === 1 ? '' : 's'}`, attrs: { type: 'button' } });
    go.addEventListener('click', () => {
      const r = applyCover(state.plan.assignments, cover);
      commit(`${r.covered} covered for ${member.name}${r.open ? `, ${r.open} still need${r.open === 1 ? 's' : ''} a helper` : ''}.`, r.open ? 'info' : 'success');
    });
    preview.replaceChildren(list, go);
  });
  return el('div', { className: 'cover-box' }, [
    el('label', { className: 'plan-filter', attrs: { for: 'coverDay' } }, [el('span', { text: `${member.name} is sick or away on ` }), select]),
    preview,
  ]);
}

// One household change that would staff more chores. Planning again is slow for big households,
// so the answer is kept until the household or last week's chores change.
let fixCache = { key: '', fix: null };
function renderFix() {
  const signature = householdSignature(state);
  if (state.plan.signature !== signature || state.plan.assignments.every((a) => a.memberId)) return null;
  const key = `${signature}|${state.plan.weekStart}`;
  if (fixCache.key !== key) fixCache = { key, fix: suggestFix(state.members, state.chores, { history: state.history, maxMinutes: LIMITS.minutesPerDay[1] }) };
  const { fix } = fixCache;
  const member = fix && state.members.find((m) => m.id === fix.memberId);
  if (!member) return null;
  const change = fix.minutesPerDay ? `gave ${member.name} ${fix.minutesPerDay} minutes a day (now ${member.minutesPerDay})` : `made ${member.name} available on ${DAYS[fix.day]}`;
  const left = fix.openAfter === 0 ? 'every chore would have a helper' : `chores without a helper would drop from ${fix.openBefore} to ${fix.openAfter}`;
  return el('p', { className: 'today-status', text: `Suggested fix: if you ${change} and planned again, ${left}.`, attrs: { id: 'suggestedFix' } });
}

// Points from the last four recorded weeks, so a month of effort adds up in one place.
function renderPastWeeks() {
  const t = pastPoints(state.members, state.past, state.plan.weekStart, { memberId: focusMemberId });
  if (!t) return null;
  const head = el('tr', {}, [
    el('th', { text: 'Person', attrs: { scope: 'col' } }),
    ...t.weeks.map((w) => el('th', { text: formatWeek(w), attrs: { scope: 'col' } })),
    el('th', { text: 'Total', attrs: { scope: 'col' } }),
  ]);
  const body = t.rows.map((r) => el('tr', {}, [
    el('th', { text: r.name, attrs: { scope: 'row' } }),
    ...r.points.map((p) => el('td', { text: p === null ? '\u2013' : String(p) })),
    el('td', { className: 'past-total', text: String(r.total) }),
  ]));
  return el('details', { className: 'past-weeks', attrs: { id: 'pastWeeks' } }, [
    el('summary', { text: `Points from past weeks (${t.weeks.length})` }),
    el('div', { className: 'past-scroll' }, [el('table', {}, [el('thead', {}, [head]), el('tbody', {}, body)])]),
  ]);
}

function renderPlan() {
  const out = els.planOutput;
  if (!state.plan || state.plan.assignments.length === 0) {
    out.replaceChildren(el('div', { className: 'empty-state', text: 'Add your household and chores, then press “Plan this week”. Or load the sample family to see how it works.' }));
    return;
  }
  const chores = choreById();
  const memberById = new Map(state.members.map((m) => [m.id, m]));
  const metrics = planMetrics(state.members, state.chores, state.plan.assignments);
  
  const isThisWeek = state.plan.weekStart === mondayOf();
  const today = (new Date().getDay() + 6) % 7;

  if (focusMemberId && !memberById.has(focusMemberId)) focusMemberId = '';
  const focus = focusMemberId ? memberById.get(focusMemberId) : null;
  const filter = el('select', { className: 'assign-select', attrs: { id: 'planFilter', 'aria-label': 'Show chores for' } });
  filter.append(el('option', { text: 'Everyone', attrs: { value: '' } }));
  for (const m of state.members) filter.append(el('option', { text: m.name, attrs: { value: m.id } }));
  filter.value = focusMemberId;
  filter.addEventListener('change', () => {
    focusMemberId = filter.value;
    renderPlan();
    document.getElementById('planFilter')?.focus();
  });
  const shareBtn = focus ? el('button', { className: 'btn btn-secondary share-btn', text: `Share ${focus.name}'s list`, attrs: { type: 'button' } }) : null;
  shareBtn?.addEventListener('click', () => shareList(focus));
  const pointsBtn = el('button', { className: 'btn btn-secondary share-btn', text: 'Download points (CSV)', attrs: { type: 'button', title: 'Points, chores done and streaks per person this week, for allowances or rewards' } });
  pointsBtn.addEventListener('click', downloadPoints);
  const chartBtn = el('button', { className: 'btn btn-secondary share-btn', text: focus ? `Print ${focus.name}'s reward chart` : 'Print reward charts', attrs: { type: 'button', title: 'One sheet per person with tick boxes and the points they can earn this week' } });
  chartBtn.addEventListener('click', () => printRewardCharts(focus?.id || ''));
  const textBtn = el('button', { className: 'btn btn-secondary share-btn', text: 'Copy week as text', attrs: { type: 'button', title: 'Plain text of this week\u2019s chores to paste into a family chat' } });
  textBtn.addEventListener('click', () => copyWeekText(focus?.id || ''));
  const savedRate = loadAllowanceRate();
  const rateInput = el('input', { className: 'rate-input', attrs: { id: 'allowanceRate', type: 'text', inputmode: 'decimal', maxlength: '7', placeholder: '0.00', autocomplete: 'off', 'aria-describedby': 'allowanceHint' } });
  rateInput.value = savedRate ? formatMoney(savedRate) : '';
  rateInput.addEventListener('change', () => {
    const typed = rateInput.value.trim();
    const rate = parseAllowanceRate(typed);
    if (typed && !rate) {
      showToast('Allowance per point must be a number from 0.01 to 100.', 'error');
      rateInput.value = loadAllowanceRate() ? formatMoney(loadAllowanceRate()) : '';
      return;
    }
    saveAllowanceRate(rate);
    rateInput.value = rate ? formatMoney(rate) : '';
    showToast(rate ? `Allowance set to ${formatMoney(rate)} per point.` : 'Allowance turned off.');
  });
  const rateField = el('label', { className: 'plan-filter rate-field', attrs: { title: 'Optional. Adds an allowance column to the points file. Saved only in this browser.' } }, [
    el('span', { text: 'Allowance per point ' }),
    rateInput,
    el('span', { className: 'visually-hidden', text: 'Optional. Adds an allowance column to the points file.', attrs: { id: 'allowanceHint' } }),
  ]);
  const icsBtn = focus ? el('button', { className: 'btn btn-secondary share-btn', text: 'Add to calendar', attrs: { type: 'button', title: 'Download a calendar file (.ics) with this week\u2019s chores' } }) : null;
  icsBtn?.addEventListener('click', () => {
    const items = rowsToItems(shareItems(state.plan, state.chores, focus.id));
    if (items.length === 0) return showToast(`${focus.name} has no chores this week.`, 'error');
    downloadIcs({ name: focus.name, weekStart: state.plan.weekStart, items });
  });
  const header = el('div', { className: 'plan-header' }, [
    el('h3', { text: focus ? `Week of ${formatWeek(state.plan.weekStart)} \u00b7 chores for ${focus.name}` : `Week of ${formatWeek(state.plan.weekStart)}` }),
    el('div', { className: 'plan-tools' }, [el('label', { className: 'plan-filter' }, [el('span', { text: 'Show chores for ' }), filter]), shareBtn, textBtn, icsBtn, rateField, pointsBtn, chartBtn]),
    el('div', { className: 'share-box', attrs: { id: 'shareBox' } }),
    state.plan.signature !== householdSignature(state)
      ? el('p', { className: 'plan-warning', text: 'Your household or chores changed since this plan was made. Plan again to include the changes.' })
      : null,
  ]);

  const coverBox = focus ? renderCover(focus, isThisWeek ? today : 0) : null;
  const fixLine = focus ? null : renderFix();
  const todayLine = isThisWeek ? renderToday(today, focus) : null;

  const columns = DAYS.map((dayName, day) => {
    const items = assignmentsFor(state.plan.assignments, focusMemberId).filter((a) => a.day === day && chores.has(a.choreId));
    const list = el('ul', { className: 'day-list' });
    for (const a of items) {
      const chore = chores.get(a.choreId);
      const member = a.memberId ? memberById.get(a.memberId) : null;
      const box = el('input', { attrs: { type: 'checkbox', id: `done-${a.id}`, 'aria-label': `Mark ${chore.name} on ${dayName} as done` } });
      box.checked = a.done;
      box.disabled = !member;
      box.addEventListener('change', () => {
        a.done = box.checked;
        commit(a.done ? `${chore.name} done. Nice work${member ? `, ${member.name}` : ''}!` : null);
      });

      const select = el('select', { className: 'assign-select', attrs: { 'aria-label': `Who does ${chore.name} on ${dayName}` } });
      select.append(el('option', { text: 'Needs a helper', attrs: { value: '' } }));
      for (const m of state.members) {
        if (m.id === a.memberId || canTake(m, a, chore)) select.append(el('option', { text: m.name, attrs: { value: m.id } }));
      }
      select.value = a.memberId || '';
      select.addEventListener('change', () => {
        a.memberId = select.value || null;
        a.done = false;
        commit('Chore reassigned.');
      });

      const li = el('li', { className: `day-item${a.done ? ' is-done' : ''}${member ? '' : ' is-open'}` }, [
        el('label', { className: 'day-item-main', attrs: { for: `done-${a.id}` } }, [box, el('span', { text: `${chore.name} (${chore.minutes} min)` })]),
        select,
      ]);
      const trades = focusMemberId && member && !a.done ? swapOptions(state.members, state.chores, state.plan.assignments, a.id) : [];
      if (trades.length > 0) {
        const swap = el('select', { className: 'assign-select swap-select', attrs: { 'aria-label': `Trade ${chore.name} on ${dayName} for another chore` } });
        swap.append(el('option', { text: 'Trade with...', attrs: { value: '' } }));
        const byId = new Map(state.plan.assignments.map((x) => [x.id, x]));
        for (const t of trades) {
          const other = byId.get(t.id);
          const who = memberById.get(t.memberId);
          swap.append(el('option', { text: `${who.name}: ${chores.get(other.choreId).name} (${DAYS[other.day]})`, attrs: { value: t.id } }));
        }
        // Picking a trade offers two ways: do it now, or send the other person a request to accept.
        const actions = el('div', { className: 'trade-actions' });
        swap.addEventListener('change', () => {
          actions.replaceChildren();
          if (!swap.value) return;
          const other = byId.get(swap.value);
          const who = memberById.get(other.memberId);
          const now = el('button', { className: 'btn btn-small', text: 'Trade now', attrs: { type: 'button' } });
          now.addEventListener('click', () => {
            if (applySwap(state.members, state.chores, state.plan.assignments, a.id, other.id)) {
              commit(`${member.name} and ${who.name} traded ${chore.name} and ${chores.get(other.choreId).name}.`);
            } else {
              swap.value = '';
              actions.replaceChildren();
              showToast('That trade no longer fits. Pick another one.', 'error');
            }
          });
          const ask = el('button', { className: 'btn btn-small btn-secondary', text: `Ask ${who.name}`, attrs: { type: 'button' } });
          ask.addEventListener('click', () => sendTradeRequest(a.id, other.id, who.name));
          actions.replaceChildren(now, ask);
        });
        li.append(swap, actions);
      }
      if (!member) {
        const inst = { day: a.day, minAge: chore.minAge, minutes: chore.minutes };
        li.append(el('p', { className: 'open-reason', text: unassignedReason(state.members, inst) }));
      }
      list.append(li);
    }
    if (items.length === 0) list.append(el('li', { className: 'day-empty', text: 'No chores' }));
    const isToday = isThisWeek && day === today;
    // Days that have come: one button to tick everything left, for catching up in the evening.
    const openCount = state.plan.weekStart < mondayOf() || (isThisWeek && day <= today) ? openOnDay(state.plan.assignments, day, focusMemberId).length : 0;
    const allDone = openCount > 1 ? el('button', { className: 'btn btn-small btn-secondary day-done', text: 'Mark all done', attrs: { type: 'button', 'aria-label': `Mark all ${openCount} open chores on ${dayName} as done` } }) : null;
    allDone?.addEventListener('click', (event) => markDayDone(day, event));
    return el('section', { className: `day-column${isToday ? ' is-today' : ''}`, attrs: { 'aria-label': isToday ? `${dayName}, today` : dayName } }, [
      el('h4', { text: isToday ? `${dayName} \u00b7 today` : dayName, attrs: isToday ? { 'aria-current': 'date' } : {} }),
      list,
      allDone,
    ]);
  });

  out.replaceChildren(header, todayLine || '', fixLine || '', coverBox || '', renderSummary(metrics), el('div', { className: 'week-grid' }, columns), renderPastWeeks() || '');
}

/* ---------- printable reward chart ---------- */
function printRewardCharts(memberId) {
  const rate = loadAllowanceRate();
  const sheets = rewardChart(state.members, state.chores, state.plan, { memberId, rate });
  if (!sheets.length) return showToast('No chores to put on a chart this week.', 'error');
  document.getElementById('rewardCharts')?.remove();
  const wrap = el('section', { className: 'reward-charts', attrs: { id: 'rewardCharts', 'aria-hidden': 'true' } });
  for (const s of sheets) {
    const cols = s.days.map((items, day) => {
      const list = el('ul', { className: 'reward-day-list' });
      for (const x of items) {
        list.append(el('li', {}, [
          el('span', { className: `reward-box${x.done ? ' is-done' : ''}`, text: x.done ? '\u2713' : '' }),
          el('span', { className: 'reward-chore', text: x.name }),
          el('span', { className: 'reward-pts', text: `${x.points} pt${x.points === 1 ? '' : 's'}` }),
        ]));
      }
      if (!items.length) list.append(el('li', { className: 'reward-free', text: 'Day off' }));
      return el('div', { className: 'reward-day' }, [el('h3', { text: DAYS[day] }), list]);
    });
    const goal = s.maxAllowance
      ? `Finish everything to earn ${s.possible} points (${s.maxAllowance} allowance).`
      : `Finish everything to earn ${s.possible} points.`;
    wrap.append(el('article', { className: 'reward-sheet' }, [
      el('p', { className: 'reward-kicker', text: `Week of ${formatWeek(s.weekStart || mondayOf())}` }),
      el('h2', { text: `${s.name}'s chore chart` }),
      el('p', { className: 'reward-goal', text: goal }),
      el('div', { className: 'reward-grid' }, cols),
      el('div', { className: 'reward-badges' }, [
        el('span', { className: 'reward-badges-title', text: 'Badges to earn:' }),
        ...s.badges.map((b) => el('span', { className: `reward-badge${b.earned ? ' is-earned' : ''}` }, [
          el('span', { className: 'reward-badge-dot', text: b.earned ? '\u2605' : '' }),
          el('span', { text: `${b.label} (${b.hint.toLowerCase()})` }),
        ])),
      ]),
      el('div', { className: 'reward-total' }, [el('span', { text: 'Points earned: ________' }), el('span', { text: 'Grown-up check: ________' })]),
      el('p', { className: 'reward-foot', text: 'Tick a box when the chore is done. 1 point per 5 minutes of chore time. Made with Intelligent Chore Planning.' }),
    ]));
  }
  document.body.append(wrap);
  document.body.classList.add('print-rewards');
  window.print();
}
window.addEventListener('afterprint', () => {
  document.body.classList.remove('print-rewards');
  document.getElementById('rewardCharts')?.remove();
});

/* ---------- weekly points report ---------- */
function downloadPoints() {
  const week = state.plan?.weekStart;
  const thisWeek = mondayOf();
  const throughDay = week === thisWeek ? (new Date().getDay() + 6) % 7 : 6;
  const rows = pointsRows(state.members, state.chores, state.plan, { throughDay });
  if (!rows.length) return showToast('No chores this week yet.', 'error');
  const rate = loadAllowanceRate();
  const url = URL.createObjectURL(new Blob(['\ufeff', pointsCsv(rows, { rate })], { type: 'text/csv;charset=utf-8' }));
  const link = el('a', { attrs: { href: url, download: `chore-points-${week || thisWeek}.csv` } });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const total = rows.reduce((sum, r) => sum + r.points, 0);
  showToast(rate ? `Points saved. Allowance this week: ${formatMoney(total * rate)} in total.` : 'Points saved as a spreadsheet file.');
}

function loadAllowanceRate() {
  try {
    return parseAllowanceRate(localStorage.getItem(ALLOWANCE_KEY));
  } catch {
    return 0;
  }
}

function saveAllowanceRate(rate) {
  try {
    if (rate) localStorage.setItem(ALLOWANCE_KEY, String(rate));
    else localStorage.removeItem(ALLOWANCE_KEY);
  } catch (error) {
    console.error('Could not save the allowance rate.', error);
  }
}

/* ---------- calendar file ---------- */
function downloadIcs(list) {
  const text = toIcs(list);
  if (!text) return showToast('Could not build the calendar file.', 'error');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const safe = list.name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'chores';
  const link = el('a', { attrs: { href: url, download: `chores-${safe}-${list.weekStart}.ics` } });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Calendar file saved. Open it to add the chores to your calendar.');
}

/* ---------- read-only share links ---------- */
async function shareList(member) {
  const items = shareItems(state.plan, state.chores, member.id);
  if (items.length === 0) return showToast(`${member.name} has no chores this week.`, 'error');
  const url = `${location.origin}${location.pathname}${encodeShare({ name: member.name, weekStart: state.plan.weekStart, items })}`;
  const box = document.getElementById('shareBox');
  const field = el('input', { className: 'share-url', attrs: { type: 'text', readonly: '', 'aria-label': `Share link for ${member.name}` } });
  field.value = url;
  box?.replaceChildren(field, el('p', { className: 'share-note', text: `Anyone with this link can see ${member.name}'s chores for this week. The list lives in the link itself; nothing is uploaded.` }));
  try {
    await navigator.clipboard.writeText(url);
    showToast('Share link copied.');
  } catch {
    field.focus();
    field.select();
    showToast('Copy the link from the box below the plan header.');
  }
}

/* ---------- plain text for a family chat ---------- */
async function copyWeekText(memberId) {
  const text = weekText(state.members, state.chores, state.plan, { memberId, weekLabel: formatWeek(state.plan.weekStart) });
  if (!text) return showToast('No chores to copy this week.', 'error');
  try {
    await navigator.clipboard.writeText(text);
    document.getElementById('shareBox')?.replaceChildren();
    showToast('Week copied. Paste it into your family chat.');
  } catch {
    const field = el('textarea', { className: 'share-url share-text', attrs: { readonly: '', rows: '8', 'aria-label': 'This week\u2019s chores as text' } });
    field.value = text;
    document.getElementById('shareBox')?.replaceChildren(field);
    field.focus();
    field.select();
    showToast('Copy the text from the box below the plan header.');
  }
}

/* ---------- trade requests ---------- */
async function sendTradeRequest(giveId, takeId, toName) {
  const hash = tradeRequest(state.plan, state.members, state.chores, giveId, takeId);
  if (!hash) return showToast('That trade no longer fits. Pick another one.', 'error');
  const url = `${location.origin}${location.pathname}${hash}`;
  const box = document.getElementById('shareBox');
  const field = el('input', { className: 'share-url', attrs: { type: 'text', readonly: '', 'aria-label': `Trade request link for ${toName}` } });
  field.value = url;
  box?.replaceChildren(field, el('p', { className: 'share-note', text: `Send this to ${toName}. Nothing changes until ${toName} opens it on the device with the family plan and taps Accept.` }));
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Trade request for ${toName} copied.`);
  } catch {
    field.focus();
    field.select();
    showToast('Copy the request link from the box below the plan header.');
  }
}

function clearHash() {
  history.replaceState(null, '', location.pathname + location.search);
}

function renderTradeRequest(req) {
  document.getElementById('tradeRequest')?.remove();
  if (req === undefined) return;
  const check = checkTrade(req, state.plan, state.members, state.chores);
  const close = el('button', { className: 'btn btn-secondary', text: check.ok ? 'Decline' : 'Open the planner', attrs: { type: 'button' } });
  close.addEventListener('click', () => {
    clearHash();
    renderTradeRequest(undefined);
    if (check.ok) showToast('Trade declined. Nothing changed.');
  });
  const buttons = [close];
  if (check.ok) {
    const accept = el('button', { className: 'btn btn-primary', text: 'Accept trade', attrs: { type: 'button' } });
    accept.addEventListener('click', () => {
      clearHash();
      renderTradeRequest(undefined);
      const again = checkTrade(req, state.plan, state.members, state.chores);
      if (!again.ok) return showToast(again.reason, 'error');
      applySwap(state.members, state.chores, state.plan.assignments, req.giveId, req.takeId);
      commit(`${req.to} accepted: ${req.from} now does ${req.take}, ${req.to} does ${req.give}.`);
    });
    buttons.unshift(accept);
  }
  const dayOf = (id) => DAYS[Number(id.split('@')[1])];
  const card = el('section', { className: 'card trade-card', attrs: { id: 'tradeRequest', 'aria-labelledby': 'trade-title', role: 'region' } }, [
    el('p', { className: 'shared-kicker', text: 'Trade request' }),
    req ? el('h2', { text: `${req.from} asks ${req.to} to trade`, attrs: { id: 'trade-title' } }) : el('h2', { text: 'Trade request', attrs: { id: 'trade-title' } }),
    req ? el('p', { text: `${req.from} gives ${req.give} (${dayOf(req.giveId)}) and takes ${req.to}'s ${req.take} (${dayOf(req.takeId)}).` }) : null,
    check.ok ? el('p', { className: 'muted', text: 'Both people stay within their time, days and age limits after this trade.' }) : el('p', { className: 'open-reason', text: check.reason }),
    el('div', { className: 'shared-actions' }, buttons),
  ]);
  document.getElementById('main-content').prepend(card);
  card.scrollIntoView();
}

function renderSharedView(shared) {
  document.getElementById('sharedView')?.remove();
  document.body.classList.toggle('shared-view', Boolean(shared));
  if (!shared) return;
  const totalMinutes = shared.items.reduce((sum, item) => sum + item.minutes, 0);
  const days = DAYS.map((dayName, day) => {
    const items = shared.items.filter((item) => item.day === day);
    const list = el('ul', { className: 'day-list' });
    for (const item of items) {
      list.append(el('li', { className: `day-item${item.done ? ' is-done' : ''}` }, [
        el('span', { text: `${item.chore} (${item.minutes} min)` }),
        item.done ? el('span', { className: 'shared-done', text: 'Done' }) : null,
      ]));
    }
    if (items.length === 0) list.append(el('li', { className: 'day-empty', text: 'No chores' }));
    return el('section', { className: 'day-column', attrs: { 'aria-label': dayName } }, [el('h4', { text: dayName }), list]);
  });
  const addCal = el('button', { className: 'btn btn-primary', text: 'Add to my calendar', attrs: { type: 'button' } });
  addCal.addEventListener('click', () => downloadIcs(shared));
  const back = el('button', { className: 'btn btn-secondary', text: 'Open the planner', attrs: { type: 'button' } });
  back.addEventListener('click', () => {
    history.replaceState(null, '', location.pathname + location.search);
    renderSharedView(null);
  });
  const view = el('section', { className: 'card shared-card', attrs: { id: 'sharedView', 'aria-labelledby': 'shared-title' } }, [
    el('p', { className: 'shared-kicker', text: 'Shared chore list (read only)' }),
    el('h2', { text: `${shared.name}'s chores`, attrs: { id: 'shared-title' } }),
    el('p', { className: 'muted', text: `Week of ${formatWeek(shared.weekStart)} \u00b7 ${shared.items.length} chores \u00b7 ${totalMinutes} min in total` }),
    el('div', { className: 'week-grid' }, days),
    el('div', { className: 'shared-actions' }, [addCal, back]),
  ]);
  document.getElementById('main-content').prepend(view);
  view.scrollIntoView();
}

function checkShareLink() {
  if (location.hash.startsWith(TRADE_PREFIX)) {
    renderSharedView(null);
    return renderTradeRequest(decodeTrade(location.hash));
  }
  renderTradeRequest(undefined);
  if (!location.hash.startsWith(SHARE_PREFIX)) return renderSharedView(null);
  const shared = decodeShare(location.hash);
  if (!shared) showToast('This share link is broken or incomplete.', 'error');
  renderSharedView(shared);
}

function render() {
  renderMembers();
  renderChores();
  renderPlan();
}

/* ---------- wiring ---------- */
buildDayPicker();
els.memberForm.addEventListener('submit', addMember);
const newChoreDays = choreDayPicker(els.choreTimes);
els.choreDays.append(...newChoreDays.nodes);
els.choreForm.addEventListener('submit', addChore);
els.starterBtn.addEventListener('click', addStarters);
els.planBtn.addEventListener('click', planThisWeek);
els.nextWeekBtn.addEventListener('click', planNextWeek);
els.printBtn.addEventListener('click', () => {
  if (!state.plan) return showToast('Make a plan before printing.', 'error');
  document.body.classList.add('print-charts');
  window.print();
});
window.addEventListener('afterprint', () => document.body.classList.remove('print-charts'));
els.exportBtn.addEventListener('click', exportPlan);
els.importInput.addEventListener('change', importPlan);
els.demoBtn.addEventListener('click', loadDemo);
els.resetBtn.addEventListener('click', resetAll);
window.addEventListener('hashchange', checkShareLink);
render();
checkShareLink();
