import type { AnnotationPayload, GitHubConfig, PdfDocumentItem } from '../types/annotation';

const GITHUB_API = 'https://api.github.com';

function normalizeDir(dir: string): string {
  return dir.replace(/^\/+|\/+$/g, '');
}

function joinPath(...parts: string[]): string {
  return parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

export const TARGET_REPO = {
  owner: 'andiarman',
  repo: 'WARannotate',
  branch: 'main',
  directory: 'pdfs',
} as const;

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return uint8ToBase64(bytes);
}

export function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildHeaders(token: string, extra: Record<string, string> = {}): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

interface GitHubContentEntry {
  name: string;
  path: string;
  sha: string;
  size: number;
  type: 'file' | 'dir';
  download_url: string | null;
  html_url: string;
  content?: string;
}

export async function testGitHubConnection(config: GitHubConfig): Promise<{ ok: boolean; message: string }> {
  if (!config.owner || !config.repo || !config.token) {
    return { ok: false, message: 'Owner, Repo, dan Token GitHub wajib diisi.' };
  }
  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
  const res = await fetch(url, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return {
      ok: false,
      message: err.message || `Gagal terhubung ke GitHub (${res.status})`,
    };
  }
  const data = await res.json();
  return {
    ok: true,
    message: `Terhubung ke ${data.full_name} (${data.private ? 'Private' : 'Public'})`,
  };
}

export async function listGitHubPdfs(config: GitHubConfig): Promise<PdfDocumentItem[]> {
  const dir = normalizeDir(config.directory);
  const branch = config.branch || 'main';
  const dirUrl = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${dir}?ref=${encodeURIComponent(branch)}`;

  const res = await fetch(dirUrl, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });

  if (res.status === 404) {
    return [];
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal membaca direktori GitHub (${res.status})`);
  }

  const entries: GitHubContentEntry[] = await res.json();
  if (!Array.isArray(entries)) {
    return [];
  }

  const pdfFiles = entries.filter(
    (item) => item.type === 'file' && item.name.toLowerCase().endsWith('.pdf')
  );

  // Fetch .annotations folder metadata if it exists
  const annDir = joinPath(dir, '.annotations');
  const annMap = new Map<string, { sha: string; payload: AnnotationPayload }>();

  try {
    const annUrl = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annDir}?ref=${encodeURIComponent(branch)}`;
    const annRes = await fetch(annUrl, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (annRes.ok) {
      const annEntries: GitHubContentEntry[] = await annRes.json();
      if (Array.isArray(annEntries)) {
        await Promise.all(
          annEntries
            .filter((a) => a.type === 'file' && a.name.endsWith('.json'))
            .map(async (annEntry) => {
              try {
                const fileRes = await fetch(
                  `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annEntry.path}?ref=${encodeURIComponent(branch)}`,
                  { headers: buildHeaders(config.token), cache: 'no-store' }
                );
                if (fileRes.ok) {
                  const fileJson: GitHubContentEntry = await fileRes.json();
                  if (fileJson.content) {
                    const parsed: AnnotationPayload = JSON.parse(base64ToUtf8(fileJson.content));
                    const targetPdfName = annEntry.name.replace(/\.json$/i, '');
                    annMap.set(targetPdfName, { sha: fileJson.sha, payload: parsed });
                  }
                }
              } catch {
                // Ignore malformed annotation sidecars
              }
            })
        );
      }
    }
  } catch {
    // No .annotations folder yet
  }

  return pdfFiles.map((file) => {
    const ann = annMap.get(file.name);
    const count = ann?.payload.annotations?.length ?? 0;
    const isAnnotated =
      ann?.payload.status === 'sudah_anotate' || count > 0;

    return {
      name: file.name,
      path: file.path,
      sha: file.sha,
      size: file.size,
      downloadUrl: file.download_url || '',
      htmlUrl: file.html_url,
      status: isAnnotated ? 'sudah_anotate' : 'baru_masuk',
      annotationCount: count,
      lastAnnotatedAt: ann?.payload.updatedAt,
      lastAnnotatedBy: ann?.payload.updatedBy,
      annotationFileSha: ann?.sha,
      source: 'github',
    };
  });
}

export async function fetchGitHubPdfBytes(
  config: GitHubConfig,
  path: string
): Promise<Uint8Array> {
  const branch = config.branch || 'main';
  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, {
    headers: buildHeaders(config.token, {
      Accept: 'application/vnd.github.raw',
    }),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh PDF dari GitHub (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function fetchGitHubAnnotations(
  config: GitHubConfig,
  pdfFileName: string
): Promise<{ payload: AnnotationPayload | null; sha?: string }> {
  const dir = normalizeDir(config.directory);
  const branch = config.branch || 'main';
  const annPath = joinPath(dir, '.annotations', `${pdfFileName}.json`);
  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annPath}?ref=${encodeURIComponent(branch)}`;

  const res = await fetch(url, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });

  if (res.status === 404) {
    return { payload: null };
  }
  if (!res.ok) {
    throw new Error(`Gagal memuat anotasi (${res.status})`);
  }
  const data: GitHubContentEntry = await res.json();
  if (!data.content) {
    return { payload: null, sha: data.sha };
  }
  const payload: AnnotationPayload = JSON.parse(base64ToUtf8(data.content));
  return { payload, sha: data.sha };
}

async function getExistingFileSha(
  config: GitHubConfig,
  path: string
): Promise<string | undefined> {
  const branch = config.branch || 'main';
  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });
  if (!res.ok) return undefined;
  const data: GitHubContentEntry = await res.json();
  return data.sha;
}

export async function uploadPdfToGitHub(
  config: GitHubConfig,
  fileName: string,
  bytes: Uint8Array,
  commitMessage?: string
): Promise<{ path: string; sha: string }> {
  if (!config.token.trim()) {
    throw new Error('TOKEN_REQUIRED');
  }
  const dir = normalizeDir(config.directory);
  const safeName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const targetPath = joinPath(dir, safeName);
  const branch = config.branch || 'main';

  const existingSha = await getExistingFileSha(config, targetPath);

  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${targetPath}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message: commitMessage || `Upload PDF: ${safeName}`,
      content: uint8ToBase64(bytes),
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal upload PDF ke GitHub (${res.status})`);
  }

  const result = await res.json();
  return {
    path: result.content?.path || targetPath,
    sha: result.content?.sha || '',
  };
}

export async function saveAnnotationsToGitHub(
  config: GitHubConfig,
  payload: AnnotationPayload,
  knownSha?: string,
  flattenedPdfBytes?: Uint8Array
): Promise<{ sha: string }> {
  if (!config.token.trim()) {
    throw new Error('TOKEN_REQUIRED');
  }
  const dir = normalizeDir(config.directory);
  const branch = config.branch || 'main';
  const annPath = joinPath(dir, '.annotations', `${payload.fileName}.json`);

  let sha = knownSha || (await getExistingFileSha(config, annPath));

  const putBody = (currentSha?: string) =>
    JSON.stringify({
      message: `Update annotations for ${payload.fileName} (${payload.annotations.length} items)`,
      content: utf8ToBase64(JSON.stringify(payload, null, 2)),
      branch,
      ...(currentSha ? { sha: currentSha } : {}),
    });

  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annPath}`;
  let res = await fetch(url, {
    method: 'PUT',
    headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: putBody(sha),
  });

  // Retry once on 409 conflict
  if (res.status === 409) {
    sha = await getExistingFileSha(config, annPath);
    res = await fetch(url, {
      method: 'PUT',
      headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
      body: putBody(sha),
    });
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal menyimpan anotasi ke GitHub (${res.status})`);
  }

  const result = await res.json();

  // Optionally also save a flattened annotated PDF copy into <dir>/annotated/<filename>
  if (flattenedPdfBytes) {
    const annotatedPath = joinPath(dir, 'annotated', payload.fileName);
    const annPdfSha = await getExistingFileSha(config, annotatedPath);
    await fetch(
      `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annotatedPath}`,
      {
        method: 'PUT',
        headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message: `Export annotated PDF: ${payload.fileName}`,
          content: uint8ToBase64(flattenedPdfBytes),
          branch,
          ...(annPdfSha ? { sha: annPdfSha } : {}),
        }),
      }
    );
  }

  return { sha: result.content?.sha || '' };
}

export async function deletePdfFromGitHub(
  config: GitHubConfig,
  item: PdfDocumentItem
): Promise<void> {
  if (!config.token.trim()) {
    throw new Error('TOKEN_REQUIRED');
  }
  const branch = config.branch || 'main';
  const url = `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${item.path}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message: `Delete PDF: ${item.name}`,
      sha: item.sha,
      branch,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal menghapus PDF (${res.status})`);
  }

  // Clean up sidecar annotation if it exists
  const dir = normalizeDir(config.directory);
  const annPath = joinPath(dir, '.annotations', `${item.name}.json`);
  const annSha = item.annotationFileSha || (await getExistingFileSha(config, annPath));
  if (annSha) {
    await fetch(
      `${GITHUB_API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${annPath}`,
      {
        method: 'DELETE',
        headers: buildHeaders(config.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message: `Delete annotations for ${item.name}`,
          sha: annSha,
          branch,
        }),
      }
    );
  }
}
