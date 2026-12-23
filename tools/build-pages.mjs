import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('_site/', root);
if (existsSync(output)) throw new Error('Build output already exists: ' + fileURLToPath(output));

const sourceHtml = readFileSync(new URL('index.html', root), 'utf8');
const html = sourceHtml
  .replace('class="signup-form" action="/api/leads"', 'class="signup-form" data-pages')
  .replace(
    'class="button button-lime submit-button" type="submit"',
    'class="button button-lime submit-button" type="submit" disabled aria-describedby="pages-form-note"'
  )
  .replace(
    '<p class="form-status" role="status" aria-live="polite"></p>',
    '<p class="form-status" role="status" aria-live="polite" hidden></p>\n          <p id="pages-form-note" class="form-status">На GitHub Pages отправка заявок недоступна.</p>'
  );
if (!html.includes('data-pages') || !html.includes('id="pages-form-note"') || !html.includes('disabled aria-describedby="pages-form-note"')) {
  throw new Error('Could not disable form submission for GitHub Pages');
}

const css = readFileSync(new URL('styles.css', root), 'utf8');
const assets = new Set(
  [...(sourceHtml + '\n' + css).matchAll(/(?:src=["']|href=["']|url\(\s*["']?)(assets\/[a-z\d/_-]+(?:\/[a-z\d_-]+)*\.(?:svg|ico|png|jpe?g|webp|woff2))(?=[?#"'\s)])/gi)]
    .map((match) => match[1])
);
mkdirSync(output);
for (const file of ['styles.css', 'script.js', ...assets]) {
  const destination = new URL(file, output);
  mkdirSync(new URL('./', destination), { recursive: true });
  copyFileSync(new URL(file, root), destination);
}
writeFileSync(new URL('index.html', output), html);
writeFileSync(new URL('.nojekyll', output), '');
console.log('Prepared ' + (assets.size + 4) + ' public files.');
