import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderGit2,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AnnotationPayload,
  DocumentStatus,
  GitHubConfig,
  PdfAnnotation,
  PdfDocumentItem,
} from './types/annotation';
import {
  TARGET_REPO,
  deletePdfFromGitHub,
  fetchGitHubAnnotations,
  fetchGitHubPdfBytes,
  listGitHubPdfs,
  saveAnnotationsToGitHub,
  uploadPdfToGitHub,
} from './services/github';
import { PdfAnnotatorView } from './components/PdfAnnotatorView';

const TOKEN_STORAGE_KEY = 'warannotate_github_token_v1';
const AUTHOR_STORAGE_KEY = 'warannotate_author_v1';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const envToken = (import.meta.env.VITE_GITHUB_TOKEN as string | undefined) || '';

  const [token, setToken] = useState<string>(() => {
    return envToken || localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  });
  const [authorName, setAuthorName] = useState<string>(() => {
    return localStorage.getItem(AUTHOR_STORAGE_KEY) || 'Andi';
  });

  const config: GitHubConfig = {
    owner: TARGET_REPO.owner,
    repo: TARGET_REPO.repo,
    branch: TARGET_REPO.branch,
    directory: TARGET_REPO.directory,
    token,
    authorName,
  };

  const [docs, setDocs] = useState<PdfDocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [filterStatus, setFilterStatus] = useState<'all' | DocumentStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Minimal token modal only when write access is needed and token isn't set
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [tokenDraft, setTokenDraft] = useState(token);
  const [authorDraft, setAuthorDraft] = useState(authorName);

  // Active opened document in Annotator view
  const [activeDoc, setActiveDoc] = useState<{
    item: PdfDocumentItem;
    bytes: Uint8Array;
    annotations: PdfAnnotation[];
    annotationSha?: string;
  } | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDocuments = useCallback(async () => {
    setErrorMsg(null);
    setLoadingDocs(true);
    try {
      const items = await listGitHubPdfs({
        owner: TARGET_REPO.owner,
        repo: TARGET_REPO.repo,
        branch: TARGET_REPO.branch,
        directory: TARGET_REPO.directory,
        token,
        authorName,
      });
      setDocs(items);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoadingDocs(false);
    }
  }, [token, authorName]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  const handleSaveToken = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanToken = tokenDraft.trim();
    const cleanAuthor = authorDraft.trim() || 'Andi';
    setToken(cleanToken);
    setAuthorName(cleanAuthor);
    localStorage.setItem(TOKEN_STORAGE_KEY, cleanToken);
    localStorage.setItem(AUTHOR_STORAGE_KEY, cleanAuthor);
    setShowTokenModal(false);
    setErrorMsg(null);
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!token.trim()) {
      setTokenDraft('');
      setAuthorDraft(authorName);
      setShowTokenModal(true);
      return;
    }
    setErrorMsg(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (!file.name.toLowerCase().endsWith('.pdf')) {
          throw new Error(`File "${file.name}" bukan PDF.`);
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        await uploadPdfToGitHub(config, file.name, bytes);
      }
      await loadDocuments();
    } catch (err) {
      const msg = (err as Error).message;
      if (msg === 'TOKEN_REQUIRED') {
        setShowTokenModal(true);
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOpenDoc = async (item: PdfDocumentItem) => {
    setOpeningId(item.path);
    setErrorMsg(null);
    try {
      const [bytes, annRes] = await Promise.all([
        fetchGitHubPdfBytes(config, item.path),
        fetchGitHubAnnotations(config, item.name),
      ]);
      setActiveDoc({
        item,
        bytes,
        annotations: annRes.payload?.annotations || [],
        annotationSha: annRes.sha || item.annotationFileSha,
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setOpeningId(null);
    }
  };

  const handleSaveAnnotations = async (
    annotations: PdfAnnotation[],
    flattenedPdf: Uint8Array
  ) => {
    if (!activeDoc) return;
    if (!token.trim()) {
      setShowTokenModal(true);
      throw new Error('Masukkan GitHub Token untuk menyimpan ke repositori.');
    }
    const { item, annotationSha } = activeDoc;

    const payload: AnnotationPayload = {
      fileName: item.name,
      fileSha: item.sha,
      status: annotations.length > 0 ? 'sudah_anotate' : 'baru_masuk',
      updatedAt: new Date().toISOString(),
      updatedBy: authorName || 'Andi',
      annotations,
    };

    const res = await saveAnnotationsToGitHub(
      config,
      payload,
      annotationSha,
      flattenedPdf
    );

    setActiveDoc({
      ...activeDoc,
      annotations,
      annotationSha: res.sha,
    });
    await loadDocuments();
  };

  const handleDeleteDoc = async (item: PdfDocumentItem) => {
    if (!token.trim()) {
      setShowTokenModal(true);
      return;
    }
    if (!confirm(`Hapus "${item.name}" dari GitHub?`)) return;
    setErrorMsg(null);
    try {
      await deletePdfFromGitHub(config, item);
      await loadDocuments();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  if (activeDoc) {
    return (
      <>
        <PdfAnnotatorView
          docItem={activeDoc.item}
          pdfBytes={activeDoc.bytes}
          initialAnnotations={activeDoc.annotations}
          authorName={authorName || 'Andi'}
          onBack={() => {
            setActiveDoc(null);
            loadDocuments();
          }}
          onSave={handleSaveAnnotations}
        />
        {showTokenModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-400" />
                  Otorisasi Tulis ke GitHub
                </h2>
                <button
                  onClick={() => setShowTokenModal(false)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveToken} className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    GitHub Personal Access Token (PAT)
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="ghp_... / github_pat_..."
                    value={tokenDraft}
                    onChange={(e) => setTokenDraft(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTokenModal(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    Simpan Token
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </>
    );
  }

  const totalCount = docs.length;
  const baruMasukCount = docs.filter((d) => d.status === 'baru_masuk').length;
  const sudahAnotateCount = docs.filter((d) => d.status === 'sudah_anotate').length;

  const filteredDocs = docs.filter((d) => {
    const matchesStatus = filterStatus === 'all' || d.status === filterStatus;
    const matchesSearch = d.name
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  return (
    <div
      className="min-h-screen bg-slate-950 text-slate-100 flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {/* Top Navbar */}
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                WARannotate
              </h1>
              <a
                href={`https://github.com/${TARGET_REPO.owner}/${TARGET_REPO.repo}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-indigo-300 transition"
              >
                <FolderGit2 className="w-3.5 h-3.5 text-indigo-400" />
                <span>
                  {TARGET_REPO.owner}/{TARGET_REPO.repo} ({TARGET_REPO.branch})
                </span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="hidden"
              onChange={(e) => handleUploadFiles(e.target.files)}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-semibold text-white shadow-lg shadow-indigo-600/20 transition"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              {uploading ? 'Mengunggah...' : 'Upload PDF'}
            </button>
            {!envToken && (
              <button
                onClick={() => {
                  setTokenDraft(token);
                  setAuthorDraft(authorName);
                  setShowTokenModal(true);
                }}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition ${
                  token
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                }`}
                title="Atur GitHub Personal Access Token untuk upload & simpan"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{token ? 'Token Aktif' : 'Set Token'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {errorMsg && (
          <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Stats Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
            <p className="text-xs text-slate-400">Total Dokumen PDF</p>
            <p className="text-2xl font-bold text-white mt-1">{totalCount}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900 border border-amber-500/20">
            <div className="flex items-center justify-between">
              <p className="text-xs text-amber-300 font-medium">Baru Masuk</p>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <p className="text-2xl font-bold text-white mt-1">{baruMasukCount}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900 border border-emerald-500/20">
            <div className="flex items-center justify-between">
              <p className="text-xs text-emerald-300 font-medium">Sudah Anotate</p>
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="text-2xl font-bold text-white mt-1">{sudahAnotateCount}</p>
          </div>
        </div>

        {/* Filter & Search */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800">
            {(
              [
                { id: 'all', label: `Semua (${totalCount})` },
                { id: 'baru_masuk', label: `Baru Masuk (${baruMasukCount})` },
                { id: 'sudah_anotate', label: `Sudah Anotate (${sudahAnotateCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilterStatus(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  filterStatus === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama file PDF..."
                className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
              />
            </div>
            <button
              onClick={loadDocuments}
              disabled={loadingDocs}
              title="Muat ulang daftar dari GitHub"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 transition"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingDocs ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Document List */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
          {loadingDocs ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
              <p className="text-xs">
                Mengambil daftar PDF dari {TARGET_REPO.owner}/{TARGET_REPO.repo}...
              </p>
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="text-center py-16 px-4">
              <Upload className="w-10 h-10 text-slate-700 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-300">
                Belum ada file PDF di repositori {TARGET_REPO.owner}/{TARGET_REPO.repo}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Seret & lepas file PDF ke sini atau klik tombol "Upload PDF" untuk mengunggah langsung ke GitHub.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {filteredDocs.map((item) => {
                const isOpening = openingId === item.path;
                return (
                  <div
                    key={item.path}
                    className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-slate-800/35 transition flex-wrap"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`p-2.5 rounded-xl shrink-0 ${
                          item.status === 'sudah_anotate'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-amber-500/15 text-amber-400'
                        }`}
                      >
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="text-sm font-semibold text-slate-100 truncate max-w-xs sm:max-w-md">
                            {item.name}
                          </span>
                          {item.status === 'sudah_anotate' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3" />
                              Sudah Anotate ({item.annotationCount})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <Clock className="w-3 h-3" />
                              Baru Masuk
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 mt-1">
                          <span>{formatBytes(item.size)}</span>
                          <span>•</span>
                          <span className="truncate max-w-[200px]">{item.path}</span>
                          {item.lastAnnotatedAt && (
                            <>
                              <span>•</span>
                              <span>
                                Diperbarui{' '}
                                {new Date(item.lastAnnotatedAt).toLocaleString('id-ID', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                                {item.lastAnnotatedBy ? ` oleh ${item.lastAnnotatedBy}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleOpenDoc(item)}
                        disabled={isOpening}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-semibold text-white transition"
                      >
                        {isOpening && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Buka & Anotasi
                      </button>
                      {item.htmlUrl && (
                        <a
                          href={item.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Lihat di GitHub"
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        onClick={() => handleDeleteDoc(item)}
                        title="Hapus PDF"
                        className="p-2 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Drag & Drop overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-indigo-950/80 backdrop-blur-sm border-4 border-dashed border-indigo-400 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <Upload className="w-12 h-12 text-indigo-300 mx-auto mb-2" />
            <p className="text-lg font-bold text-white">
              Lepaskan file PDF untuk mengunggah ke GitHub
            </p>
            <p className="text-xs text-indigo-200 mt-1">
              Otomatis masuk ke {TARGET_REPO.owner}/{TARGET_REPO.repo} dengan status "Baru Masuk"
            </p>
          </div>
        </div>
      )}

      {/* Lightweight PAT modal (only for write operations if VITE_GITHUB_TOKEN is not set) */}
      {showTokenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-400" />
                <h2 className="text-sm font-semibold text-white">
                  GitHub Token untuk Upload & Simpan
                </h2>
              </div>
              <button
                onClick={() => setShowTokenModal(false)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveToken} className="p-5 space-y-4">
              <p className="text-xs text-slate-400">
                Repositori <strong className="text-slate-200">{TARGET_REPO.owner}/{TARGET_REPO.repo}</strong> sudah terhubung otomatis. Untuk mengunggah PDF atau menyimpan anotasi ke GitHub, masukkan PAT dengan izin <code className="text-slate-200">Contents: Read & Write</code> (atau isi <code className="text-slate-200">VITE_GITHUB_TOKEN</code> di <code className="text-slate-200">.env.local</code>).
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  GitHub Personal Access Token (PAT)
                </label>
                <input
                  type="password"
                  required
                  placeholder="ghp_... atau github_pat_..."
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nama Reviewer
                </label>
                <input
                  type="text"
                  value={authorDraft}
                  onChange={(e) => setAuthorDraft(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTokenModal(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Simpan Token
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
