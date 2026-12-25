import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('_vercel-static/', root);
if (existsSync(output)) throw new Error('Build output already exists: ' + fileURLToPath(output));

function replaceRequired(source, before, after) {
  if (!source.includes(before)) throw new Error('Static build: missing source fragment: ' + before);
  return source.replace(before, after);
}

const notice = 'Онлайн-запись временно недоступна. Форма не отправляет данные.';
const sourceHtml = readFileSync(new URL('index.html', root), 'utf8');
let html = replaceRequired(sourceHtml,
  'class="signup-form" action="/api/leads" method="post"',
  'class="signup-form" data-static aria-describedby="static-form-note"');
html = replaceRequired(html,
  'class="button button-lime submit-button" type="submit"',
  'class="button button-lime submit-button" type="submit" disabled aria-describedby="static-form-note"');
html = replaceRequired(html,
  '<p class="form-status" role="status" aria-live="polite"></p>',
  '<p class="form-status" role="status" aria-live="polite" hidden></p>\n          <p id="static-form-note" class="form-status">' + notice + '</p>');

// Stop every submit event before validation or fetch, including Enter and requestSubmit().
// The original script and the server-backed local form stay unchanged.
const script = replaceRequired(readFileSync(new URL('script.js', root), 'utf8').replaceAll('\r\n', '\n'),
  "  form.addEventListener('submit', async event => {\n    event.preventDefault();",
  "  form.addEventListener('submit', async event => {\n    event.preventDefault();\n    if (form.hasAttribute('data-static')) return;");
const css = readFileSync(new URL('styles.css', root), 'utf8');
const assets = new Set(
  [...(sourceHtml + '\n' + css).matchAll(/(?:src=["']|href=["']|url\(\s*["']?)(assets\/[a-z\d/_-]+(?:\/[a-z\d_-]+)*\.(?:svg|ico|png|jpe?g|webp|woff2))(?=[?#"'\s)])/gi)]
    .map(match => match[1])
);
for (const file of assets) {
  if (!existsSync(new URL(file, root))) throw new Error('Missing public asset: ' + file);
}

// Allowlist: no server, environment files, SQLite, admin pages or QA artifacts.
mkdirSync(output);
for (const file of ['styles.css', ...assets]) {
  const destination = new URL(file, output);
  mkdirSync(new URL('./', destination), { recursive: true });
  copyFileSync(new URL(file, root), destination);
}
writeFileSync(new URL('index.html', output), html);
writeFileSync(new URL('script.js', output), script);
console.log('Prepared static landing: ' + (assets.size + 3) + ' public files.');
