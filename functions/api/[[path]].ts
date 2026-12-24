interface Env {
  GITHUB_TOKEN?: string;
}

const OWNER = 'andiarman';
const REPO = 'WARannotate';
const BRANCH = 'main';
const ALLOWED_ORIGINS = new Set([
  'https://andiarman.github.io',
  'https://warannotate.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin)
    ? origin
    : 'https://warannotate.pages.dev';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(data: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request),
    },
  });
}

function isSafePdfPath(path: string): boolean {
  if (!path) return false;
  const clean = path.replace(/^\/+|\/+$/g, '');
  return clean === 'pdfs' || clean.startsWith('pdfs/');
}

function ghHeaders(env: Env, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'WARannotate-Cloudflare-Pages',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (env.GITHUB_TOKEN && env.GITHUB_TOKEN.trim()) {
    headers.Authorization = `Bearer ${env.GITHUB_TOKEN.trim()}`;
  }
  return headers;
}

export async function onRequest(context: {
  request: Request;
  env: Env;
  params: { path?: string[] };
}): Promise<Response> {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const url = new URL(request.url);
  const subPath = '/' + (context.params.path?.join('/') || '');

  if (subPath === '/health' && request.method === 'GET') {
    return jsonResponse(
      { ok: true, repo: `${OWNER}/${REPO}`, hasToken: Boolean(env.GITHUB_TOKEN) },
      200,
      request
    );
  }

  if (subPath === '/commits' && request.method === 'GET') {
    const path = url.searchParams.get('path') || '';
    if (!isSafePdfPath(path)) {
      return jsonResponse({ message: 'Path not allowed' }, 403, request);
    }
    const ghUrl = `https://api.github.com/repos/${OWNER}/${REPO}/commits?path=${encodeURIComponent(path)}&per_page=12`;
    let res = await fetch(ghUrl, { headers: ghHeaders(env) });
    if (res.status === 401 && env.GITHUB_TOKEN) {
      res = await fetch(ghUrl, { headers: ghHeaders({}) });
    }
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    });
  }

  if (subPath === '/contents' && request.method === 'GET') {
    const path = url.searchParams.get('path') || 'pdfs';
    const ref = url.searchParams.get('ref') || BRANCH;
    if (!isSafePdfPath(path)) {
      return jsonResponse({ message: 'Path not allowed' }, 403, request);
    }
    const ghUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}?ref=${encodeURIComponent(ref)}`;
    let res = await fetch(ghUrl, { headers: ghHeaders(env) });
    if (res.status === 401 && env.GITHUB_TOKEN) {
      // Fallback to unauthenticated read for public repo if token is invalid/expired
      res = await fetch(ghUrl, { headers: ghHeaders({}) });
    }
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    });
  }

  if (subPath === '/raw' && request.method === 'GET') {
    const path = url.searchParams.get('path') || '';
    if (!isSafePdfPath(path)) {
      return jsonResponse({ message: 'Path not allowed' }, 403, request);
    }
    const rawUrl = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}/${path}`;
    let res = await fetch(rawUrl, { headers: ghHeaders(env, '*/*') });
    if (res.status === 401 && env.GITHUB_TOKEN) {
      res = await fetch(rawUrl, { headers: ghHeaders({}, '*/*') });
    }
    const contentType = path.toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : 'application/octet-stream';
    const hasVersion = Boolean(url.searchParams.get('v'));
    return new Response(res.body, {
      status: res.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': hasVersion ? 'public, max-age=86400' : 'no-store',
        ...corsHeaders(request),
      },
    });
  }

  if (
    subPath === '/contents' &&
    (request.method === 'PUT' || request.method === 'DELETE')
  ) {
    if (!env.GITHUB_TOKEN) {
      return jsonResponse(
        { message: 'GITHUB_TOKEN secret belum dipasang di Cloudflare Pages.' },
        503,
        request
      );
    }
    const payload = (await request.json()) as Record<string, unknown>;
    const path = String(payload.path || '');
    if (!isSafePdfPath(path)) {
      return jsonResponse({ message: 'Path not allowed' }, 403, request);
    }
    const ghUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`;
    const { path: _ignored, ...ghBody } = payload;
    const res = await fetch(ghUrl, {
      method: request.method,
      headers: {
        ...ghHeaders(env),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...ghBody, branch: BRANCH }),
    });
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    });
  }

  return jsonResponse({ message: 'Not found' }, 404, request);
}
