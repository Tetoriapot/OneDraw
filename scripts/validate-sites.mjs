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
const canonicalUrl = html.match(
  /<link rel="canonical" href="([^"]+)"/,
)?.[1];
const ogUrl = html.match(
  /<meta property="og:url" content="([^"]+)"/,
)?.[1];
const faviconHref = html.match(
  /<link rel="icon"[^>]*href="([^"]+)"/,
)?.[1];
const manifestLinkIsPrivateCompatible =
  /<link\s+rel="manifest"\s+href="\.\/manifest\.webmanifest"\s+crossorigin="use-credentials"\s*\/?>/.test(
    html,
  );

if (
  rootResponse.status !== 200 ||
  rootResponse.headers.get('cache-control') !== 'no-cache' ||
  !rootResponse.headers.get('content-type')?.startsWith('text/html') ||
  !html.includes('OneDraw') ||
  ogImage !== `${origin}/og.png` ||
  twitterImage !== `${origin}/og.png` ||
  canonicalUrl !== `${origin}/` ||
  ogUrl !== `${origin}/` ||
  faviconHref !== './favicon.png' ||
  !manifestLinkIsPrivateCompatible
) {
  throw new Error('The generated Worker did not serve the OneDraw home page.');
}

const requiredSecurityHeaders = {
  'content-security-policy': ["default-src 'self'", "frame-ancestors 'none'"],
  'cross-origin-opener-policy': ['same-origin'],
  'permissions-policy': ['camera=()', 'microphone=()'],
  'referrer-policy': ['strict-origin-when-cross-origin'],
  'strict-transport-security': ['max-age=31536000'],
  'x-content-type-options': ['nosniff'],
  'x-frame-options': ['DENY'],
};

function assertSecurityHeaders(response, label) {
  for (const [headerName, expectedParts] of Object.entries(
    requiredSecurityHeaders,
  )) {
    const actual = response.headers.get(headerName) ?? '';
    if (!expectedParts.every((part) => actual.includes(part))) {
      throw new Error(
        `The generated Worker omitted ${headerName} for ${label}.`,
      );
    }
  }
}

assertSecurityHeaders(rootResponse, 'home');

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

const manifestResponse = await worker.fetch(
  new Request(`${origin}/manifest.webmanifest`),
);
if (
  manifestResponse.status !== 200 ||
  manifestResponse.headers.get('content-type') !==
    'application/manifest+json; charset=utf-8' ||
  manifestResponse.headers.get('cache-control') !== 'no-cache'
) {
  throw new Error('The generated Worker did not serve the PWA manifest safely.');
}
const manifest = await manifestResponse.json();
if (
  manifest.name !== 'OneDraw' ||
  manifest.short_name !== 'OneDraw' ||
  manifest.id !== './' ||
  manifest.start_url !== './' ||
  manifest.scope !== './' ||
  manifest.display !== 'standalone' ||
  !Array.isArray(manifest.icons) ||
  !manifest.icons.some((icon) => icon.sizes === '192x192') ||
  !manifest.icons.some((icon) => icon.sizes === '512x512')
) {
  throw new Error('The generated PWA manifest is incomplete.');
}

const aboutResponse = await worker.fetch(
  new Request(`${origin}/about.html`, {
    headers: { Accept: 'text/html' },
  }),
);
const aboutHtml = await aboutResponse.text();
if (
  aboutResponse.status !== 200 ||
  !aboutResponse.headers.get('content-type')?.startsWith('text/html') ||
  !aboutHtml.includes('id="privacy"') ||
  !aboutHtml.includes('id="terms"') ||
  !aboutHtml.includes('id="accessibility"') ||
  !aboutHtml.includes('https://tetoriapot.sakura.ne.jp/index.html')
) {
  throw new Error('The generated Worker did not serve the public information page.');
}
assertSecurityHeaders(aboutResponse, 'public information');

const legalStyleResponse = await worker.fetch(
  new Request(`${origin}/legal.css`),
);
if (
  legalStyleResponse.status !== 200 ||
  !legalStyleResponse.headers.get('content-type')?.startsWith('text/css')
) {
  throw new Error('The generated Worker did not serve the public information styles.');
}

const robotsResponse = await worker.fetch(new Request(`${origin}/robots.txt`));
const robotsText = await robotsResponse.text();
if (
  robotsResponse.status !== 200 ||
  !robotsResponse.headers.get('content-type')?.startsWith('text/plain') ||
  !robotsText.includes('Allow: /')
) {
  throw new Error('The generated Worker did not serve robots.txt.');
}

function readPngSize(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.byteLength < 24 ||
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a
  ) {
    return null;
  }
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
  };
}

for (const size of [192, 512]) {
  const response = await worker.fetch(
    new Request(`${origin}/icons/icon-${size}.png`),
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const dimensions = readPngSize(bytes);
  if (
    response.status !== 200 ||
    response.headers.get('content-type') !== 'image/png' ||
    dimensions?.width !== size ||
    dimensions.height !== size
  ) {
    throw new Error(`The generated Worker did not serve the ${size}px PWA icon.`);
  }
}

const topicResponse = await worker.fetch(
  new Request(`${origin}/data/topics.ja.json`),
);
const topicData = await topicResponse.json();
if (
  topicResponse.status !== 200 ||
  topicResponse.headers.get('content-type') !==
    'application/json; charset=utf-8' ||
  topicData.schemaVersion !== 1 ||
  !topicData.categories?.subject
) {
  throw new Error('The generated Worker did not serve the bundled topic data.');
}

const serviceWorkerResponse = await worker.fetch(
  new Request(`${origin}/sw.js`),
);
const serviceWorkerSource = await serviceWorkerResponse.text();
if (
  serviceWorkerResponse.status !== 200 ||
  serviceWorkerResponse.headers.get('content-type') !==
    'text/javascript; charset=utf-8' ||
  serviceWorkerResponse.headers.get('cache-control') !== 'no-cache' ||
  !serviceWorkerSource.includes("const CACHE_PREFIX = 'onedraw-shell-'") ||
  !serviceWorkerSource.includes('./about.html') ||
  !serviceWorkerSource.includes('./legal.css') ||
  !serviceWorkerSource.includes('./data/topics.ja.json') ||
  serviceWorkerSource.includes('./og.png')
) {
  throw new Error('The generated Service Worker is incomplete or unsafe.');
}
assertSecurityHeaders(serviceWorkerResponse, 'service worker');

const skipWaitingOccurrences = serviceWorkerSource.match(
  /self\.skipWaiting\(\)/g,
)?.length;
if (skipWaitingOccurrences !== 1) {
  throw new Error('The generated Service Worker must only skip waiting explicitly.');
}

console.log(
  `Validated Sites Worker: home, public information, security headers, PWA shell, topic data, social image, favicon, robots, 404 handling, and ${assetPaths.length} linked assets.`,
);
