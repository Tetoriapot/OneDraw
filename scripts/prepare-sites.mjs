import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, extname, relative, resolve, sep } from 'node:path';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = resolve(scriptDirectory, '..');
const distDirectory = resolve(projectDirectory, 'dist');
const serverDirectory = resolve(projectDirectory, 'dist', 'server');

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const textExtensions = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.map',
  '.svg',
  '.txt',
  '.webmanifest',
  '.xml',
]);

async function collectFiles(directory) {
  const files = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      (entry.name === 'server' || entry.name === '.openai')
    ) {
      continue;
    }

    const absolutePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(absolutePath)));
    } else if (entry.isFile()) {
      files.push(absolutePath);
    }
  }

  return files;
}

const assets = {};
for (const absolutePath of await collectFiles(distDirectory)) {
  const extension = extname(absolutePath).toLowerCase();
  const routePath = `/${relative(distDirectory, absolutePath)
    .split(sep)
    .join('/')}`;
  const file = await readFile(absolutePath);

  assets[routePath] = {
    body: textExtensions.has(extension)
      ? file.toString('utf8')
      : file.toString('base64'),
    encoding: textExtensions.has(extension) ? 'utf8' : 'base64',
    type: contentTypes[extension] ?? 'application/octet-stream',
  };
}

if (!assets['/index.html']) {
  throw new Error('dist/index.html was not found.');
}

const workerSource = `const assets = new Map(Object.entries(${JSON.stringify(
  assets,
)}));

function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function cacheControl(pathname) {
  return pathname.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
}

function removeTagContaining(html, marker) {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return html;
  const startIndex = html.lastIndexOf('<', markerIndex);
  const endIndex = html.indexOf('>', markerIndex);
  if (startIndex < 0 || endIndex < 0) return html;
  return html.slice(0, startIndex) + html.slice(endIndex + 1);
}

function responseBody(asset, pathname, requestUrl) {
  if (asset.encoding === 'base64') return decodeBase64(asset.body);
  if (pathname !== '/index.html') return asset.body;

  const absoluteOgUrl = new URL('/og.png', requestUrl).href;
  const absoluteRootUrl = new URL('/', requestUrl).href;
  const metadata =
    '    <link rel="canonical" href="' + absoluteRootUrl + '" />\\n' +
    '    <meta property="og:url" content="' + absoluteRootUrl + '" />\\n' +
    '    <meta property="og:image" content="' + absoluteOgUrl + '" />\\n' +
    '    <meta name="twitter:image" content="' + absoluteOgUrl + '" />';
  let body = removeTagContaining(asset.body, 'rel="canonical"');
  body = removeTagContaining(body, 'property="og:url"');
  body = removeTagContaining(body, 'property="og:image"');
  body = removeTagContaining(body, 'name="twitter:image"');
  return body.replace('</head>', metadata + '\\n  </head>');
}

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      });
    }

    const url = new URL(request.url);
    let pathname = url.pathname === '/' ? '/index.html' : url.pathname;
    if (pathname === '/favicon.ico' && !assets.has(pathname)) {
      pathname = '/favicon.png';
    }
    let asset = assets.get(pathname);

    if (!asset) {
      return new Response('Not Found', { status: 404 });
    }

    const headers = new Headers({
      'Cache-Control': cacheControl(pathname),
      'Content-Security-Policy': "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; manifest-src 'self'; media-src 'self'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; style-src-attr 'unsafe-inline'; style-src-elem 'self'; worker-src 'self'",
      'Content-Type': asset.type,
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=(), fullscreen=(self), screen-wake-lock=(self)',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    const body =
      request.method === 'HEAD'
        ? null
        : responseBody(asset, pathname, request.url);

    return new Response(body, { status: 200, headers });
  },
};
`;

await mkdir(serverDirectory, { recursive: true });
await writeFile(resolve(serverDirectory, 'index.js'), workerSource, 'utf8');
