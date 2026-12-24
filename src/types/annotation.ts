export type AnnotationTool =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'pen'
  | 'rect'
  | 'circle'
  | 'arrow'
  | 'text'
  | 'note'
  | 'stamp';

export type StampLabel =
  | 'APPROVED'
  | 'REVIEWED'
  | 'REVISI'
  | 'PENTING'
  | 'CONFIDENTIAL';

export interface Point {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface PdfAnnotation {
  id: string;
  page: number; // 1-indexed
  type: Exclude<AnnotationTool, 'select'>;
  color: string;
  opacity?: number;
  strokeWidth?: number;
  // Normalized bounding box (0..1 relative to page width/height)
  x: number;
  y: number;
  width: number;
  height: number;
  // For pen / freehand
  points?: Point[];
  // For arrow
  x2?: number;
  y2?: number;
  // For text / note / stamp / comment attached to highlight
  text?: string;
  comment?: string;
  fontSize?: number;
  stampLabel?: StampLabel;
  author: string;
  createdAt: string;
  updatedAt: string;
}

export type DocumentStatus = 'baru_masuk' | 'sudah_anotate';

export interface AnnotationPayload {
  fileName: string;
  fileSha?: string;
  status: DocumentStatus;
  updatedAt: string;
  updatedBy: string;
  annotations: PdfAnnotation[];
}

export interface GitHubConfig {
  owner: string;
  repo: string;
  branch: string;
  directory: string; // e.g. "pdfs" or ""
  token: string;
  authorName: string;
}

export interface PdfDocumentItem {
  name: string;
  path: string;
  sha: string;
  size: number;
  downloadUrl: string;
  htmlUrl?: string;
  status: DocumentStatus;
  annotationCount: number;
  lastAnnotatedAt?: string;
  lastAnnotatedBy?: string;
  annotationFileSha?: string;
  source: 'github';
}
