import { PDFDocument } from 'pdf-lib';

/**
 * Counts pages in a client-side File object (PDF via pdf-lib, images = 1 page).
 * Reports simulated/incremental read progress via callback so the UI can display
 * real file analysis progress before order submission.
 */
export async function inspectDocumentFile(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ pageCount: number; kind: 'pdf' | 'image' }> {
  const lowerName = file.name.toLowerCase();
  const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

  onProgress?.(15);

  if (!isPdf) {
    onProgress?.(100);
    return { pageCount: 1, kind: 'image' };
  }

  try {
    const buffer = await file.arrayBuffer();
    onProgress?.(60);
    const pdfDoc = await PDFDocument.load(buffer, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const pageCount = Math.max(1, pdfDoc.getPageCount());
    onProgress?.(100);
    return { pageCount, kind: 'pdf' };
  } catch {
    // Fallback lightweight count if PDF uses non-standard compression/encryption
    try {
      const text = await file.text();
      const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
      onProgress?.(100);
      return { pageCount: matches && matches.length > 0 ? matches.length : 1, kind: 'pdf' };
    } catch {
      onProgress?.(100);
      return { pageCount: 1, kind: 'pdf' };
    }
  }
}
