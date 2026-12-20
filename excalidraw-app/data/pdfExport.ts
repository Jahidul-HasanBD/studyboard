import { exportScene } from "@excalidraw/excalidraw";
import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";
import { getNonDeletedElements } from "@excalidraw/element";

import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { buildPdf } from "./pdf";
import { createPageFrame, ensurePageFrames, getPageFrames } from "./pages";

import type { PdfJpegPage } from "./pdf";

/**
 * Render scale for PDF pages. A4 at 96 DPI is 794 x 1123 scene units, so
 * 2x gives 1588 x 2246 pixels (about 192 DPI on paper).
 */
const PDF_EXPORT_SCALE = 2;

export type PdfSceneSource = {
  name: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null | undefined;
  files?: BinaryFiles | null;
};

/**
 * Exports a scene as a PDF with one A4 page per page frame, in page order.
 * The export is rendered in light theme on white paper, like the default
 * Excalidraw image export.
 */
export const exportSceneToPdfBlob = async ({
  name,
  elements: rawElements,
  appState,
  files,
}: PdfSceneSource): Promise<Blob> => {
  let elements: readonly ExcalidrawElement[] = ensurePageFrames(
    getNonDeletedElements(rawElements),
  );
  let pages = getPageFrames(elements);

  // An empty file still has one (blank) A4 page.
  if (!pages.length) {
    elements = [...elements, createPageFrame({ x: 0, y: 0, pageNumber: 1 })];
    pages = getPageFrames(elements);
  }

  const exportElements = getNonDeletedElements(elements);
  const exportAppState = cleanAppStateForExport(appState || {});

  const pdfPages: PdfJpegPage[] = [];
  for (const page of pages) {
    const blob = await exportScene({
      type: "jpeg",
      data: {
        elements: exportElements,
        appState: exportAppState,
        files: files || {},
      },
      config: {
        exportingFrame: page,
        scale: PDF_EXPORT_SCALE,
        theme: "light",
        canvasBackgroundColor: "#ffffff",
        padding: 0,
      },
    });

    pdfPages.push({
      jpeg: new Uint8Array(await blob.arrayBuffer()),
      width: Math.max(1, Math.round(page.width * PDF_EXPORT_SCALE)),
      height: Math.max(1, Math.round(page.height * PDF_EXPORT_SCALE)),
    });
  }

  return buildPdf({ pages: pdfPages, title: name });
};

export const getPdfFileName = (name: string): string => {
  const safeName =
    (name || "").trim().replace(/[\\/:*?"<>|]+/g, "_") || "Untitled";
  return `${safeName}.pdf`;
};

export const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser time to start the download before the URL is freed.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

export const exportSceneToPdfAndDownload = async (
  source: PdfSceneSource,
): Promise<void> => {
  const blob = await exportSceneToPdfBlob(source);
  downloadBlob(blob, getPdfFileName(source.name));
};
