// Static checks for the published site. Run in CI.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const problems = [];
const html = readFileSync(join(root, 'index.html'), 'utf8');

const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
if (!csp) problems.push('index.html: missing Content-Security-Policy meta tag');
else {
  for (const rule of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'none'"]) {
    if (!csp[1].includes(rule)) problems.push(`CSP missing: ${rule}`);
  }
  if (/unsafe-inline|unsafe-eval|\*/.test(csp[1])) problems.push('CSP must not allow unsafe-inline, unsafe-eval or wildcards');
}
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) problems.push('index.html: inline <script> found');
if (/\son[a-z]+\s*=/i.test(html)) problems.push('index.html: inline event handler found');
if (/\sstyle\s*=/i.test(html)) problems.push('index.html: inline style attribute found (blocked by CSP)');
if (/(src|href)="http:\/\//i.test(html)) problems.push('index.html: insecure http:// link');
for (const m of html.matchAll(/<a\s[^>]*target="_blank"[^>]*>/g)) {
  if (!/rel="[^"]*noopener/.test(m[0])) problems.push(`link without rel=noopener: ${m[0]}`);
}

for (const file of readdirSync(join(root, 'src'))) {
  const js = readFileSync(join(root, 'src', file), 'utf8');
  if (/\.innerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(js)) {
    problems.push(`src/${file}: uses an HTML/code injection sink`);
  }
  if (/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(js)) problems.push(`src/${file}: makes network requests`);
  if (/[^\x00-\x7F]/.test(js.replace(/(['`"]).*?\1/g, ''))) problems.push(`src/${file}: non-ASCII outside strings`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('Security checks passed.');
