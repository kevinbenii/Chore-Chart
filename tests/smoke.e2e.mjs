// Browser smoke test: loads the real page in headless Chromium and walks the main flow.
// Run with: npm run smoke   (needs Playwright: npm i --no-save playwright && npx playwright install chromium)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp',
};

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = normalize(join(ROOT, path.endsWith('/') ? `${path}index.html` : path));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const problems = [];
let step = 'start';
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()}`));

  step = 'load';
  await page.goto(base, { waitUntil: 'load' });
  assert.match(await page.title(), /chore/i);

  step = 'sample family';
  await page.click('#demoBtn');
  await page.waitForSelector('#planOutput .member-card');
  assert.equal(await page.locator('#planOutput .member-card').count(), 5, 'five member cards');
  assert.equal(await page.locator('#planOutput .day-column').count(), 7, 'seven day columns');
  assert.match(await page.textContent('#planOutput .plan-stats'), /Balance score: \d+\/100/);
  assert.match(await page.textContent('#todayStatus'), /^Today: (\d+ of \d+ done|all \d+ done|nothing planned)/, 'today strip');
  assert.equal(await page.locator('#planOutput h4[aria-current="date"]').count(), 1, 'today column marked');

  step = 'mark a day done';
  const doneBefore = await page.evaluate(() => localStorage.getItem('intelligentChorePlanner.v2'));
  const dayDone = page.locator('#planOutput .day-done').first(); // Monday has always come by the time this runs
  if (await dayDone.count()) {
    await dayDone.click();
    assert.match(await page.textContent('#toast'), /marked as done/);
    assert.equal(await page.locator('#planOutput .day-column').first().locator('.day-item:not(.is-open):not(.is-done)').count(), 0, 'every staffed chore is ticked');
    await page.click('#toast .toast-action');
    assert.equal(await page.evaluate(() => localStorage.getItem('intelligentChorePlanner.v2')), doneBefore, 'undo reopens them');
  }

  step = 'edit a person';
  const editor = page.locator('#memberList details[data-edit]').first();
  await editor.locator('summary').click();
  const minutesBox = editor.locator('input[type=number]').nth(1);
  await minutesBox.fill('999');
  await editor.locator('button[type=submit]').click();
  assert.match(await page.textContent('#toast'), /Minutes per day must be/, 'bad minutes are refused');
  await minutesBox.fill('70');
  await editor.locator('button[type=submit]').click();
  assert.match(await page.textContent('#memberList .child-meta'), /70 min\/day/, 'new minutes are saved');
  await page.click('#planBtn');
  assert.equal(await page.locator('#planOutput .member-card').count(), 5, 'planned again after the edit');

  step = 'undo a removal';
  const saved = () => page.evaluate(() => localStorage.getItem('intelligentChorePlanner.v2'));
  for (const list of ['#memberList', '#choreList']) {
    const before = await saved();
    await page.locator(`${list} .remove-chart-button`).first().click();
    assert.notEqual(await saved(), before, 'removed');
    await page.click('#toast .toast-action');
    assert.equal(await saved(), before, 'undo puts everything back');
    assert.match(await page.textContent('#toast'), /is back/);
  }

  step = 'edit a chore';
  const choreEdit = page.locator('#choreList details[data-edit-chore]').first();
  await choreEdit.locator('summary').click();
  const lengthBox = choreEdit.locator('input[type=number]').first();
  await lengthBox.fill('0');
  await choreEdit.locator('button[type=submit]').click();
  assert.match(await page.textContent('#toast'), /Minutes must be/, 'bad length is refused');
  await lengthBox.fill('12');
  await choreEdit.locator('button[type=submit]').click();
  assert.match(await page.textContent('#choreList .child-meta'), /12 min/, 'new length is saved');
  assert.match(await page.textContent('#planOutput .plan-warning'), /changed since this plan/, 'plan is marked out of date');
  await page.click('#planBtn');
  assert.equal(await page.locator('#planOutput .plan-warning', { hasText: 'changed since' }).count(), 0, 'planned again after the chore edit');

  step = 'set days for a chore';
  await choreEdit.locator('summary').click();
  for (const day of ['Tue', 'Fri']) await choreEdit.locator('.day-option', { hasText: day }).locator('input').check();
  assert.equal(await choreEdit.locator('input[type=number]').nth(1).inputValue(), '2', 'times a week follows the ticked days');
  await choreEdit.locator('button[type=submit]').click();
  assert.match(await page.textContent('#choreList .child-meta'), /Tue, Fri/, 'set days are shown');
  await page.click('#planBtn');
  const plannedDays = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('intelligentChorePlanner.v2'));
    return s.plan.assignments.filter((a) => a.choreId === s.chores[0].id).map((a) => a.day);
  });
  assert.deepEqual(plannedDays, [1, 4], 'planned on exactly those days');

  step = 'add a chore with set days';
  const choreCount = await page.locator('#choreList > li').count();
  await page.fill('#choreName', 'Bins out');
  await page.fill('#choreMinutes', '5');
  await page.fill('#choreMinAge', '8');
  for (const day of ['Mon', 'Thu']) await page.locator('#choreDays .day-option', { hasText: day }).locator('input').check();
  assert.equal(await page.inputValue('#choreTimes'), '2', 'times a week follows the ticked days');
  assert.ok(await page.isDisabled('#choreTimes'), 'times a week is set by the days');
  await page.click('#choreForm button[type=submit]');
  assert.equal(await page.locator('#choreList > li').count(), choreCount + 1, 'chore added');
  assert.match(await page.locator('#choreList .child-meta').last().textContent(), /Mon, Thu/, 'set days are kept');
  assert.equal(await page.locator('#choreDays input:checked').count(), 0, 'day boxes are cleared for the next chore');
  assert.ok(!(await page.isDisabled('#choreTimes')), 'times a week can be typed again');
  await page.locator('#choreList .remove-chart-button').last().click();
  await page.click('#planBtn');

  step = 'rename a chore';
  await choreEdit.locator('summary').click();
  await choreEdit.locator('input[type=text]').fill('Renamed <b>chore</b>');
  await choreEdit.locator('button[type=submit]').click();
  assert.equal(await page.textContent('#choreList strong'), 'Renamed <b>chore</b>', 'new name is shown as plain text');
  assert.ok(await page.locator('#planOutput', { hasText: 'Renamed <b>chore</b>' }).count(), 'the plan uses the new name');
  assert.equal(await page.locator('#planOutput .plan-warning', { hasText: 'changed since' }).count(), 0, 'a rename keeps the plan current');

  step = 'week as text';
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copiedText = t; } } }));
  await page.click('#planOutput button:has-text("Copy week as text")');
  await page.waitForFunction(() => window.copiedText);
  assert.match(await page.evaluate(() => window.copiedText), /^Chores, week of .+\n\n(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\n- .+: .+ \(\d+ min\)/);

  step = 'per-person view';
  const firstPerson = await page.$eval('#planFilter option:nth-child(2)', (o) => o.value);
  await page.selectOption('#planFilter', firstPerson);
  await page.waitForSelector('#planOutput .member-card');
  assert.equal(await page.locator('#planOutput .member-card').count(), 1, 'filtered to one person');
  assert.ok(await page.locator('#planOutput option', { hasText: 'Trade with...' }).count() > 0, 'trade menus shown');

  step = 'sick or away';
  if (await page.locator('#coverDay').count()) { // hidden late in the week when nothing is left to do
    await page.selectOption('#coverDay', { index: 1 });
    assert.match(await page.textContent('#coverPreview button'), /^(Hand over|Mark as open:) \d+ chores?$/);
    assert.ok(await page.locator('#coverPreview li').count() > 0, 'cover preview lists chores');
    await page.selectOption('#coverDay', '');
    assert.equal(await page.locator('#coverPreview li').count(), 0, 'preview clears without changing the plan');
  }

  step = 'trade request';
  const swap = page.locator('#planOutput .swap-select').first();
  const choice = await swap.locator('option:nth-child(2)').getAttribute('value');
  await swap.selectOption(choice);
  await page.click('#planOutput .trade-actions button:has-text("Ask")');
  const requestUrl = await page.inputValue('#shareBox .share-url');
  assert.match(requestUrl, /#trade=[A-Za-z0-9_-]+$/);
  await page.goto(requestUrl);
  await page.waitForSelector('#tradeRequest button:has-text("Accept trade")');
  await page.click('#tradeRequest button:has-text("Accept trade")');
  await page.waitForSelector('#tradeRequest', { state: 'detached' });
  assert.ok(!(await page.evaluate(() => location.hash)).startsWith('#trade='), 'request cleared after accepting');
  await page.goto(requestUrl);
  await page.waitForSelector('#tradeRequest');
  assert.match(await page.textContent('#tradeRequest'), /changed since this request/, 'an accepted request cannot be replayed');
  await page.click('#tradeRequest button:has-text("Open the planner")');

  step = 'calendar file';
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Add to calendar")')]);
  assert.match(download.suggestedFilename(), /^chores-[A-Za-z0-9_-]+-\d{4}-\d{2}-\d{2}\.ics$/);
  const ics = await readFile(await download.path(), 'utf8');
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.ok((ics.match(/BEGIN:VEVENT/g) || []).length > 0, 'calendar has events');

  step = 'points report';
  const [pts] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download points (CSV)")')]);
  assert.match(pts.suggestedFilename(), /^chore-points-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await pts.path(), 'utf8');
  assert.match(csv, /^\ufeffWeek of,Person,/);
  assert.ok(csv.trim().split('\r\n').length >= 3, 'points report has people');

  step = 'allowance rate';
  await page.fill('#allowanceRate', '0.25');
  await page.press('#allowanceRate', 'Tab');
  const [paid] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download points (CSV)")')]);
  const paidCsv = await readFile(await paid.path(), 'utf8');
  assert.match(paidCsv.split('\r\n')[0], /,Allowance earned$/);
  assert.match(paidCsv, /Allowance rate: 0\.25 per point\./);
  await page.fill('#allowanceRate', '');
  await page.press('#allowanceRate', 'Tab');

  step = 'reward chart';
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('#planOutput button:has-text("reward chart")');
  assert.equal(await page.locator('#rewardCharts .reward-sheet').count(), 1, 'one sheet in the per-person view');
  assert.equal(await page.locator('#rewardCharts .reward-day').count(), 7, 'seven days on the sheet');
  assert.match(await page.textContent('#rewardCharts h2'), /chore chart$/);
  assert.ok(await page.evaluate(() => document.body.classList.contains('print-rewards')));
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.locator('#rewardCharts').count(), 0, 'chart removed after printing');

  step = 'next week';
  await page.selectOption('#planFilter', '');
  await page.locator('#planOutput .day-item input[type=checkbox]:enabled').first().check();
  await page.click('#nextWeekBtn');
  await page.waitForSelector('#planOutput .member-card');
  assert.equal(await page.locator('#planOutput .member-card').count(), 5);

  step = 'past weeks';
  await page.click('#pastWeeks summary');
  assert.equal(await page.locator('#pastWeeks thead th').count(), 3, 'person, one past week, total');
  assert.ok(await page.locator('#pastWeeks tbody tr').count() >= 1, 'past week has people');

  assert.deepEqual(problems, [], 'no console errors, page errors or failed requests');
  console.log('smoke: ok');
} catch (err) {
  console.error(`smoke failed at step "${step}"`);
  console.error(err.message);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
