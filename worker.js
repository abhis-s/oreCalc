// Serves custom 404 responses on static asset misses without inheriting immutable /assets/* cache headers.
const NO_STORE_HEADERS = {
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
};

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const notFoundRes = await env.ASSETS.fetch(new URL('/404', url.origin));
        const headers = new Headers(notFoundRes.headers);

        for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
            headers.set(key, value);
        }
        headers.delete('etag');
        headers.delete('cf-cache-status');
        if (url.hostname === 'beta.clashcalc.com') {
            headers.set('X-Robots-Tag', 'noindex, nofollow');
        }

        if (request.method === 'HEAD') {
            await notFoundRes.body?.cancel();
            return new Response(null, { status: 404, headers });
        }

        return new Response(notFoundRes.body, { status: 404, headers });
    }
};
