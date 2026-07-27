import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const workerPath = pathToFileURL(
  resolve(import.meta.dirname, '..', 'dist', 'server', 'index.js'),
);
const worker = (await import(`${workerPath.href}?build=${Date.now()}`)).default;
const origin = 'https://onedraw.example';

const rootResponse = await worker.fetch(
  new Request(`${origin}/`, {
    headers: { Accept: 'text/html' },
  }),
);
const html = await rootResponse.text();

if (
  rootResponse.status !== 200 ||
  !rootResponse.headers.get('content-type')?.startsWith('text/html') ||
  !html.includes('OneDraw')
) {
  throw new Error('The generated Worker did not serve the OneDraw home page.');
}

const assetPaths = [
  ...new Set(
    [...html.matchAll(/(?:src|href|content)="(\.?\/[^"#?]+)"/g)].map(
      (match) => new URL(match[1], `${origin}/`).pathname,
    ),
  ),
];

for (const assetPath of assetPaths) {
  const response = await worker.fetch(new Request(`${origin}${assetPath}`));
  if (response.status !== 200) {
    throw new Error(
      `The generated Worker returned ${response.status} for ${assetPath}.`,
    );
  }
}

const fallbackResponse = await worker.fetch(
  new Request(`${origin}/focus-room`, {
    headers: { Accept: 'text/html' },
  }),
);

if (fallbackResponse.status !== 200) {
  throw new Error('The generated Worker did not serve the SPA fallback.');
}

console.log(
  `Validated Sites Worker: home, SPA fallback, and ${assetPaths.length} assets.`,
);
