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
  return pathname === '/index.html'
    ? 'no-cache'
    : 'public, max-age=31536000, immutable';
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
    let asset = assets.get(pathname);

    if (!asset && request.headers.get('accept')?.includes('text/html')) {
      pathname = '/index.html';
      asset = assets.get(pathname);
    }

    if (!asset) {
      return new Response('Not Found', { status: 404 });
    }

    const headers = new Headers({
      'Cache-Control': cacheControl(pathname),
      'Content-Type': asset.type,
      'X-Content-Type-Options': 'nosniff',
    });
    const body =
      request.method === 'HEAD'
        ? null
        : asset.encoding === 'base64'
          ? decodeBase64(asset.body)
          : asset.body;

    return new Response(body, { status: 200, headers });
  },
};
`;

await mkdir(serverDirectory, { recursive: true });
await writeFile(resolve(serverDirectory, 'index.js'), workerSource, 'utf8');
