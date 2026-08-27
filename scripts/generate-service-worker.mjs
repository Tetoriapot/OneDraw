import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = resolve(scriptDirectory, '..');
const distDirectory = resolve(projectDirectory, 'dist');
const outputPath = resolve(distDirectory, 'sw.js');

const requiredPaths = [
  'index.html',
  'about.html',
  'legal.css',
  'manifest.webmanifest',
  'favicon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'data/topics.ja.json',
];

const hashedAssetPattern = /-[A-Za-z0-9_-]{6,}\.[^/]+$/;

const expectedContentTypes = {
  '.css': ['text/css'],
  '.html': ['text/html'],
  '.js': ['application/javascript', 'text/javascript'],
  '.json': ['application/json'],
  '.png': ['image/png'],
  '.svg': ['image/svg+xml'],
  '.webmanifest': ['application/manifest+json'],
  '.woff': ['font/woff', 'application/font-woff'],
  '.woff2': ['font/woff2'],
};

function toPosixPath(path) {
  return path.split(sep).join('/');
}

async function collectHashedAssets(directory) {
  const paths = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolutePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      paths.push(...(await collectHashedAssets(absolutePath)));
      continue;
    }
    if (!entry.isFile()) continue;

    const relativePath = toPosixPath(relative(distDirectory, absolutePath));
    if (hashedAssetPattern.test(basename(relativePath))) {
      paths.push(relativePath);
    }
  }

  return paths;
}

async function assertFile(relativePath) {
  const absolutePath = resolve(distDirectory, ...relativePath.split('/'));
  const fileStat = await stat(absolutePath).catch(() => null);
  if (!fileStat?.isFile()) {
    throw new Error(`Required offline asset is missing: dist/${relativePath}`);
  }
}

for (const relativePath of requiredPaths) {
  await assertFile(relativePath);
}

const assetsDirectory = resolve(distDirectory, 'assets');
const hashedAssets = await collectHashedAssets(assetsDirectory).catch(() => []);
if (hashedAssets.length === 0) {
  throw new Error('No hashed Vite assets were found in dist/assets.');
}

const precachePaths = [...new Set([...requiredPaths, ...hashedAssets])].sort();
if (precachePaths.includes('og.png')) {
  throw new Error('The social preview image must not be included in the offline cache.');
}

const files = await Promise.all(
  precachePaths.map(async (relativePath) => ({
    relativePath,
    contents: await readFile(
      resolve(distDirectory, ...relativePath.split('/')),
    ),
  })),
);

const versionHash = createHash('sha256');
for (const file of files) {
  versionHash.update(file.relativePath);
  versionHash.update('\0');
  versionHash.update(file.contents);
  versionHash.update('\0');
}
const cacheVersion = versionHash.digest('hex').slice(0, 16);

const contentTypeEntries = precachePaths.map((relativePath) => [
  `./${relativePath}`,
  expectedContentTypes[extname(relativePath).toLowerCase()] ?? [],
]);
const relativePrecachePaths = precachePaths.map(
  (relativePath) => `./${relativePath}`,
);

const workerSource = `const CACHE_PREFIX = 'onedraw-shell-';
const CACHE_NAME = CACHE_PREFIX + ${JSON.stringify(cacheVersion)};
const SKIP_WAITING_MESSAGE = 'ONEDRAW_SKIP_WAITING';
const PRECACHE_PATHS = Object.freeze(${JSON.stringify(relativePrecachePaths)});
const EXPECTED_CONTENT_TYPES = new Map(${JSON.stringify(contentTypeEntries)});
const SCOPE_URL = new URL(self.registration.scope);
const ROOT_URL = new URL('./', SCOPE_URL);
const OFFLINE_DOCUMENT_URL = new URL('./index.html', SCOPE_URL);
const ABOUT_DOCUMENT_URL = new URL('./about.html', SCOPE_URL);
const PRECACHE_URLS = new Map(
  PRECACHE_PATHS.map((path) => [new URL(path, SCOPE_URL).href, path]),
);

function isWithinScope(url) {
  return (
    url.origin === SCOPE_URL.origin &&
    url.pathname.startsWith(SCOPE_URL.pathname)
  );
}

function isAppNavigation(url) {
  return (
    url.pathname === ROOT_URL.pathname ||
    url.pathname === OFFLINE_DOCUMENT_URL.pathname ||
    url.pathname === ABOUT_DOCUMENT_URL.pathname
  );
}

function offlineDocumentFor(url) {
  return url.pathname === ABOUT_DOCUMENT_URL.pathname
    ? ABOUT_DOCUMENT_URL
    : OFFLINE_DOCUMENT_URL;
}

function hasExpectedContentType(response, relativePath) {
  const expected = EXPECTED_CONTENT_TYPES.get(relativePath) ?? [];
  if (expected.length === 0) return true;
  const actual = (response.headers.get('content-type') ?? '').toLowerCase();
  return expected.some((type) => actual.startsWith(type));
}

async function installOfflineShell() {
  const cache = await caches.open(CACHE_NAME);

  try {
    for (const relativePath of PRECACHE_PATHS) {
      const url = new URL(relativePath, SCOPE_URL);
      const request = new Request(url.href, {
        cache: 'reload',
        credentials: 'same-origin',
        redirect: 'error',
      });
      const response = await fetch(request);

      if (
        !response.ok ||
        response.redirected ||
        response.type === 'opaqueredirect' ||
        response.url !== url.href ||
        !hasExpectedContentType(response, relativePath)
      ) {
        throw new Error('Unable to precache ' + relativePath);
      }

      await cache.put(
        new Request(url.href, { credentials: 'same-origin' }),
        response,
      );
    }
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

async function removeOldCaches() {
  const cacheNames = await caches.keys();
  await Promise.all(
    cacheNames
      .filter(
        (cacheName) =>
          cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME,
      )
      .map((cacheName) => caches.delete(cacheName)),
  );
}

async function cacheFirst(request, cacheUrl) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(cacheUrl);
  return cached ?? fetch(request);
}

async function networkFirstNavigation(request, offlineDocumentUrl) {
  try {
    return await fetch(request);
  } catch {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(offlineDocumentUrl.href);
    return cached ?? Response.error();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(installOfflineShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(removeOldCaches());
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== SKIP_WAITING_MESSAGE) return;
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!isWithinScope(url)) return;

  if (request.mode === 'navigate') {
    if (!isAppNavigation(url)) return;
    event.respondWith(networkFirstNavigation(request, offlineDocumentFor(url)));
    return;
  }

  const relativePath = PRECACHE_URLS.get(url.href);
  if (!relativePath) return;
  event.respondWith(cacheFirst(request, url.href));
});
`;

await writeFile(outputPath, workerSource, 'utf8');
console.log(
  `Generated ${outputPath} with cache ${cacheVersion} and ${precachePaths.length} assets.`,
);
