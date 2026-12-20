import {
  getCommonBounds,
  getNonDeletedElements,
  newFrameElement,
} from "@excalidraw/element";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type {
  ExcalidrawElement,
  ExcalidrawFrameElement,
  NonDeleted,
} from "@excalidraw/element/types";

/**
 * A4 page size in scene units (CSS pixels at 96 DPI): 210mm x 297mm.
 */
export const A4_PAGE_WIDTH = 794;
export const A4_PAGE_HEIGHT = 1123;

/** Gap between two A4 pages in the vertical page stack. */
export const A4_PAGE_GAP = 80;

const PAGE_FRAME_CUSTOM_DATA_KEY = "excalidrawFileSystemPage";

export type PageFrame = NonDeleted<ExcalidrawFrameElement>;

const hasPageMarker = (element: ExcalidrawElement) =>
  element.type === "frame" &&
  element.customData?.[PAGE_FRAME_CUSTOM_DATA_KEY] === true;

export const isPageFrame = (element: ExcalidrawElement): element is PageFrame =>
  !element.isDeleted && hasPageMarker(element);

/** Page frames of a scene, ordered like pages: top to bottom, then left to right. */
export const getPageFrames = (
  elements: readonly ExcalidrawElement[],
): PageFrame[] =>
  getNonDeletedElements(elements)
    .filter(isPageFrame)
    .sort((a, b) => a.y - b.y || a.x - b.x);

/**
 * Page frames are locked A4 frames owned by the file system. Users draw on
 * them, but cannot move, resize or delete the page itself.
 */
export const createPageFrame = ({
  x,
  y,
  pageNumber,
}: {
  x: number;
  y: number;
  pageNumber: number;
}): PageFrame =>
  newFrameElement({
    x,
    y,
    width: A4_PAGE_WIDTH,
    height: A4_PAGE_HEIGHT,
    name: `Page ${pageNumber}`,
    locked: true,
    customData: { [PAGE_FRAME_CUSTOM_DATA_KEY]: true },
  });

const createPageFramesForContent = (
  elements: readonly ExcalidrawElement[],
): ExcalidrawElement[] => {
  const content = elements.filter((element) => !hasPageMarker(element));
  if (!content.length) {
    return [];
  }

  const [minX, minY, maxX, maxY] = getCommonBounds(content);
  const columns = Math.max(1, Math.ceil((maxX - minX) / A4_PAGE_WIDTH));
  const rows = Math.max(1, Math.ceil((maxY - minY) / A4_PAGE_HEIGHT));

  const frames: PageFrame[] = [];
  let pageNumber = 1;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      frames.push(
        createPageFrame({
          x: minX + column * (A4_PAGE_WIDTH + A4_PAGE_GAP),
          y: minY + row * (A4_PAGE_HEIGHT + A4_PAGE_GAP),
          pageNumber: pageNumber++,
        }),
      );
    }
  }
  return frames;
};

/**
 * Makes sure a scene with content has A4 page frames.
 *
 * - Scene already has page frames: returned as is.
 * - Scene has content but no page frames (for example a file saved before
 *   pages existed): enough A4 pages are placed so every part of the content
 *   is on a page.
 * - Empty scene: returned as is (an empty file stays empty until it has
 *   content or the user adds a page).
 */
export const ensurePageFrames = (
  rawElements: readonly ExcalidrawElement[],
): ExcalidrawElement[] => {
  const elements = [...getNonDeletedElements(rawElements)];
  if (getPageFrames(elements).length) {
    return elements;
  }
  return [...elements, ...createPageFramesForContent(elements)];
};

/** Creates the next page below the existing pages. */
export const createNextPageFrame = (
  existingPages: readonly PageFrame[],
): PageFrame => {
  if (!existingPages.length) {
    return createPageFrame({ x: 0, y: 0, pageNumber: 1 });
  }
  const left = Math.min(...existingPages.map((page) => page.x));
  const bottom = Math.max(...existingPages.map((page) => page.y + page.height));
  return createPageFrame({
    x: left,
    y: bottom + A4_PAGE_GAP,
    pageNumber: existingPages.length + 1,
  });
};

const PAGE_VIEW_OFFSETS = { top: 56, bottom: 56, left: 0, right: 0 };

/** Brings a page into the viewport. */
export const focusPageFrame = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  page: Pick<PageFrame, "x" | "y" | "width" | "height">,
  opts?: { animate?: boolean },
) => {
  excalidrawAPI.setViewport({
    target: { x: page.x, y: page.y, width: page.width, height: page.height },
    fit: "scale-down",
    animation: opts?.animate ? { duration: 250 } : false,
    offsets: PAGE_VIEW_OFFSETS,
  });
};
