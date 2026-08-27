import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const indexPath = resolve(scriptDirectory, '..', 'dist', 'index.html');
const configuredUrl = process.env.PUBLIC_URL?.trim();

function removeTagContaining(html, marker) {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return html;
  const startIndex = html.lastIndexOf('<', markerIndex);
  const endIndex = html.indexOf('>', markerIndex);
  if (startIndex < 0 || endIndex < 0) return html;
  return `${html.slice(0, startIndex)}${html.slice(endIndex + 1)}`;
}

if (!configuredUrl) {
  console.log(
    'PUBLIC_URL is not set; canonical and absolute social URLs will be added by the hosting layer.',
  );
} else {
  const publicUrl = new URL(configuredUrl);
  if (
    publicUrl.protocol !== 'https:' ||
    publicUrl.username ||
    publicUrl.password ||
    publicUrl.search ||
    publicUrl.hash
  ) {
    throw new Error('PUBLIC_URL must be a credential-free HTTPS URL.');
  }

  if (!publicUrl.pathname.endsWith('/')) publicUrl.pathname += '/';

  const canonicalUrl = publicUrl.href;
  const ogImageUrl = new URL('og.png', publicUrl).href;
  const metadata = [
    `    <link rel="canonical" href="${canonicalUrl}" />`,
    `    <meta property="og:url" content="${canonicalUrl}" />`,
  ].join('\n');

  let html = await readFile(indexPath, 'utf8');
  if (!html.includes('</head>')) {
    throw new Error('dist/index.html does not contain a closing head element.');
  }

  html = removeTagContaining(html, 'rel="canonical"');
  html = removeTagContaining(html, 'property="og:url"');
  const updated = html
    .replaceAll('content="./og.png"', `content="${ogImageUrl}"`)
    .replace('</head>', `${metadata}\n  </head>`);
  await writeFile(indexPath, updated, 'utf8');
  console.log(`Prepared public metadata for ${canonicalUrl}`);
}
