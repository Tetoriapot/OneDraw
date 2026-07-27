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
const ogImage = html.match(
  /<meta property="og:image" content="([^"]+)"/,
)?.[1];
const twitterImage = html.match(
  /<meta name="twitter:image" content="([^"]+)"/,
)?.[1];
const faviconHref = html.match(
  /<link rel="icon"[^>]*href="([^"]+)"/,
)?.[1];

if (
  rootResponse.status !== 200 ||
  rootResponse.headers.get('cache-control') !== 'no-cache' ||
  !rootResponse.headers.get('content-type')?.startsWith('text/html') ||
  !html.includes('OneDraw') ||
  ogImage !== `${origin}/og.png` ||
  twitterImage !== `${origin}/og.png` ||
  faviconHref !== './favicon.png'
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

if (assetPaths.length === 0) {
  throw new Error('The generated home page did not reference any assets.');
}

for (const assetPath of assetPaths) {
  const response = await worker.fetch(new Request(`${origin}${assetPath}`));
  if (response.status !== 200) {
    throw new Error(
      `The generated Worker returned ${response.status} for ${assetPath}.`,
    );
  }
  const cacheControl = response.headers.get('cache-control') ?? '';
  if (
    assetPath.startsWith('/assets/') !== cacheControl.includes('immutable')
  ) {
    throw new Error(`The generated Worker used an unsafe cache policy for ${assetPath}.`);
  }
}

const unknownRouteResponse = await worker.fetch(
  new Request(`${origin}/focus-room/`, {
    headers: { Accept: 'text/html' },
  }),
);

if (unknownRouteResponse.status !== 404) {
  throw new Error('The generated Worker did not reject an unknown route.');
}

const faviconResponse = await worker.fetch(
  new Request(`${origin}/favicon.ico`),
);
const directFaviconResponse = await worker.fetch(
  new Request(`${origin}/favicon.png`),
);
if (
  faviconResponse.status !== 200 ||
  faviconResponse.headers.get('content-type') !== 'image/png' ||
  directFaviconResponse.status !== 200 ||
  directFaviconResponse.headers.get('content-type') !== 'image/png'
) {
  throw new Error('The generated Worker did not serve the favicon fallback.');
}
const faviconBytes = new Uint8Array(await faviconResponse.arrayBuffer());
const directFaviconBytes = new Uint8Array(
  await directFaviconResponse.arrayBuffer(),
);
if (
  faviconBytes.length === 0 ||
  faviconBytes.length > 20_000 ||
  faviconBytes.length !== directFaviconBytes.length ||
  faviconBytes.some((byte, index) => byte !== directFaviconBytes[index])
) {
  throw new Error('The generated Worker did not serve the compact favicon consistently.');
}

const ogResponse = await worker.fetch(new Request(`${origin}/og.png`));
if (
  ogResponse.status !== 200 ||
  ogResponse.headers.get('content-type') !== 'image/png' ||
  ogResponse.headers.get('cache-control') !== 'no-cache'
) {
  throw new Error('The generated Worker did not serve the social image safely.');
}

console.log(
  `Validated Sites Worker: home, social image, favicon, 404 handling, and ${assetPaths.length} linked assets.`,
);
