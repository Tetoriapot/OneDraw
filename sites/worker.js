export default {
  async fetch(request, env) {
    if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
      return new Response('OneDraw assets are unavailable.', { status: 503 });
    }

    const response = await env.ASSETS.fetch(request);
    if (
      response.status !== 404 ||
      request.method !== 'GET' ||
      !request.headers.get('accept')?.includes('text/html')
    ) {
      return response;
    }

    const fallbackUrl = new URL('/index.html', request.url);
    return env.ASSETS.fetch(new Request(fallbackUrl, request));
  },
};
