import type { AnnotationPayload, GitHubConfig, PdfDocumentItem } from '../types/annotation';

export const TARGET_REPO = {
  owner: 'andiarman',
  repo: 'WARannotate',
  branch: 'main',
  directory: 'pdfs',
} as const;

export const WORKER_URL =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.pages.dev')
    ? '/api'
    : 'https://warannotate.pages.dev/api';

function joinPath(...parts: string[]): string {
  return parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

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

export async function checkWorkerHealth(): Promise<{ ok: boolean; hasToken: boolean }> {
  const res = await fetch(`${WORKER_URL}/health`, { cache: 'no-store' });
  if (!res.ok) return { ok: false, hasToken: false };
  return res.json();
}

export async function listGitHubPdfs(_config?: GitHubConfig): Promise<PdfDocumentItem[]> {
  const dirUrl = `${WORKER_URL}/contents?path=${encodeURIComponent(TARGET_REPO.directory)}`;
  const res = await fetch(dirUrl, { cache: 'no-store' });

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
  const annDir = joinPath(TARGET_REPO.directory, '.annotations');
  const annMap = new Map<string, { sha: string; payload: AnnotationPayload }>();

  try {
    const annUrl = `${WORKER_URL}/contents?path=${encodeURIComponent(annDir)}`;
    const annRes = await fetch(annUrl, { cache: 'no-store' });
    if (annRes.ok) {
      const annEntries: GitHubContentEntry[] = await annRes.json();
      if (Array.isArray(annEntries)) {
        await Promise.all(
          annEntries
            .filter((a) => a.type === 'file' && a.name.endsWith('.json'))
            .map(async (annEntry) => {
              try {
                const fileRes = await fetch(
                  `${WORKER_URL}/contents?path=${encodeURIComponent(annEntry.path)}`,
                  { cache: 'no-store' }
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
    const isAnnotated = ann?.payload.status === 'sudah_anotate' || count > 0;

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
  _config: GitHubConfig,
  path: string
): Promise<Uint8Array> {
  const url = `${WORKER_URL}/raw?path=${encodeURIComponent(path)}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh PDF dari GitHub (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function fetchGitHubAnnotations(
  _config: GitHubConfig,
  pdfFileName: string
): Promise<{ payload: AnnotationPayload | null; sha?: string }> {
  const annPath = joinPath(TARGET_REPO.directory, '.annotations', `${pdfFileName}.json`);
  const url = `${WORKER_URL}/contents?path=${encodeURIComponent(annPath)}`;

  const res = await fetch(url, { cache: 'no-store' });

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

async function getExistingFileSha(path: string): Promise<string | undefined> {
  const url = `${WORKER_URL}/contents?path=${encodeURIComponent(path)}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) return undefined;
  const data: GitHubContentEntry = await res.json();
  return data.sha;
}

export async function uploadPdfToGitHub(
  _config: GitHubConfig,
  fileName: string,
  bytes: Uint8Array,
  commitMessage?: string
): Promise<{ path: string; sha: string }> {
  const safeName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const targetPath = joinPath(TARGET_REPO.directory, safeName);
  const existingSha = await getExistingFileSha(targetPath);

  const res = await fetch(`${WORKER_URL}/contents`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: targetPath,
      message: commitMessage || `Upload PDF: ${safeName}`,
      content: uint8ToBase64(bytes),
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
  _config: GitHubConfig,
  payload: AnnotationPayload,
  knownSha?: string,
  flattenedPdfBytes?: Uint8Array
): Promise<{ sha: string }> {
  const annPath = joinPath(TARGET_REPO.directory, '.annotations', `${payload.fileName}.json`);
  let sha = knownSha || (await getExistingFileSha(annPath));

  const putBody = (currentSha?: string) =>
    JSON.stringify({
      path: annPath,
      message: `Update annotations for ${payload.fileName} (${payload.annotations.length} items)`,
      content: utf8ToBase64(JSON.stringify(payload, null, 2)),
      ...(currentSha ? { sha: currentSha } : {}),
    });

  let res = await fetch(`${WORKER_URL}/contents`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: putBody(sha),
  });

  if (res.status === 409) {
    sha = await getExistingFileSha(annPath);
    res = await fetch(`${WORKER_URL}/contents`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: putBody(sha),
    });
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal menyimpan anotasi ke GitHub (${res.status})`);
  }

  const result = await res.json();

  if (flattenedPdfBytes) {
    const annotatedPath = joinPath(TARGET_REPO.directory, 'annotated', payload.fileName);
    const annPdfSha = await getExistingFileSha(annotatedPath);
    await fetch(`${WORKER_URL}/contents`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: annotatedPath,
        message: `Export annotated PDF: ${payload.fileName}`,
        content: uint8ToBase64(flattenedPdfBytes),
        ...(annPdfSha ? { sha: annPdfSha } : {}),
      }),
    });
  }

  return { sha: result.content?.sha || '' };
}

export async function deletePdfFromGitHub(
  _config: GitHubConfig,
  item: PdfDocumentItem
): Promise<void> {
  const res = await fetch(`${WORKER_URL}/contents`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: item.path,
      message: `Delete PDF: ${item.name}`,
      sha: item.sha,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Gagal menghapus PDF (${res.status})`);
  }

  const annPath = joinPath(TARGET_REPO.directory, '.annotations', `${item.name}.json`);
  const annSha = item.annotationFileSha || (await getExistingFileSha(annPath));
  if (annSha) {
    await fetch(`${WORKER_URL}/contents`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: annPath,
        message: `Delete annotations for ${item.name}`,
        sha: annSha,
      }),
    });
  }
}
