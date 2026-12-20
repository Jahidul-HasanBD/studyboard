import {
  clearAppStateForLocalStorage,
  getDefaultAppState,
} from "@excalidraw/excalidraw/appState";
import {
  getNonDeletedElements,
  isInitializedImageElement,
} from "@excalidraw/element";
import { createStore, del, get, set, values } from "idb-keyval";
import { nanoid } from "nanoid";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";

import { ensurePageFrames, getPageFrames } from "./pages";

const SESSION_ACTIVE_FILE_KEY = "excalidraw-active-file-id";
const LOCAL_ACTIVE_FILE_KEY = "excalidraw-active-file-id-sync";

const DEFAULT_FILE_NAME = "Untitled";

// idb-keyval creates one store per database, so keep meta and content in
// separate databases.
const metaStore = createStore("excalidraw-files-meta", "files-meta");
const contentStore = createStore("excalidraw-files-content", "files-content");

export type ExcalidrawFileMeta = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Number of A4 pages. Missing on files saved before pages existed. */
  pageCount?: number;
};

export type ExcalidrawFileContent = {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
};

export type ExcalidrawFile = ExcalidrawFileMeta & ExcalidrawFileContent;

export type ExcalidrawSceneData = {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null;
  files?: BinaryFiles;
};

const getStorage = (storage: "session" | "local") => {
  try {
    return storage === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Active file is per browser tab. Each tab can edit a different file without
 * overwriting another tab's file.
 */
export const getActiveFileId = (): string | null => {
  try {
    return getStorage("session")?.getItem(SESSION_ACTIVE_FILE_KEY) ?? null;
  } catch {
    return null;
  }
};

/** Last active file across tabs, used to only sync tabs editing the same file. */
export const getSyncedActiveFileId = (): string | null => {
  try {
    return getStorage("local")?.getItem(LOCAL_ACTIVE_FILE_KEY) ?? null;
  } catch {
    return null;
  }
};

export const setActiveFileId = (id: string | null) => {
  try {
    if (id) {
      getStorage("session")?.setItem(SESSION_ACTIVE_FILE_KEY, id);
      getStorage("local")?.setItem(LOCAL_ACTIVE_FILE_KEY, id);
    } else {
      getStorage("session")?.removeItem(SESSION_ACTIVE_FILE_KEY);
      getStorage("local")?.removeItem(LOCAL_ACTIVE_FILE_KEY);
    }
  } catch (error: any) {
    console.error(error);
  }
};

const filterUsedFiles = (
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
): BinaryFiles => {
  const nextFiles: BinaryFiles = {};
  for (const element of elements) {
    if (
      !element.isDeleted &&
      isInitializedImageElement(element) &&
      files[element.fileId]
    ) {
      nextFiles[element.fileId] = files[element.fileId];
    }
  }
  return nextFiles;
};

const createContent = ({
  elements,
  appState,
  files,
  name,
}: {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null;
  files?: BinaryFiles;
  name: string;
}): ExcalidrawFileContent => {
  // Every file with content is made of A4 pages. Empty files stay empty.
  const nextElements = ensurePageFrames(getNonDeletedElements(elements));
  return {
    elements: nextElements,
    appState: clearAppStateForLocalStorage({
      ...getDefaultAppState(),
      ...(appState || {}),
      name,
    }),
    files: filterUsedFiles(nextElements, files || {}),
  };
};

const countPages = (elements: readonly ExcalidrawElement[]) =>
  Math.max(1, getPageFrames(elements).length);

const makeUniqueName = (
  rawName: string,
  metas: ExcalidrawFileMeta[],
): string => {
  const baseName = rawName.trim() || DEFAULT_FILE_NAME;
  const names = new Set(metas.map((meta) => meta.name));
  if (!names.has(baseName)) {
    return baseName;
  }
  let index = 2;
  while (names.has(`${baseName} ${index}`)) {
    index++;
  }
  return `${baseName} ${index}`;
};

export const listFiles = async (): Promise<ExcalidrawFileMeta[]> => {
  const metas = await values<ExcalidrawFileMeta>(metaStore);
  return metas.sort((a, b) => b.updatedAt - a.updatedAt);
};

export const loadFile = async (id: string): Promise<ExcalidrawFile | null> => {
  const [meta, content] = await Promise.all([
    get<ExcalidrawFileMeta>(id, metaStore),
    get<ExcalidrawFileContent>(id, contentStore),
  ]);

  if (!meta) {
    return null;
  }

  return {
    ...meta,
    elements: content?.elements ?? [],
    appState: content?.appState ?? {},
    files: content?.files ?? {},
  };
};

const writeNewFile = async ({
  name,
  elements,
  appState,
  files,
}: {
  name: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null;
  files?: BinaryFiles;
}): Promise<ExcalidrawFileMeta> => {
  const id = nanoid();
  const now = Date.now();
  const content = createContent({ elements, appState, files, name });
  const meta: ExcalidrawFileMeta = {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    pageCount: countPages(content.elements),
  };

  await set(id, content, contentStore);
  await set(id, meta, metaStore);

  return meta;
};

export const createFile = async (
  rawName?: string,
): Promise<ExcalidrawFileMeta> => {
  const metas = await listFiles();
  const name = makeUniqueName(rawName || DEFAULT_FILE_NAME, metas);
  return writeNewFile({
    name,
    elements: [],
    appState: null,
  });
};

export const createFileFromScene = async ({
  name,
  elements,
  appState,
  files,
}: {
  name?: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null;
  files?: BinaryFiles;
}): Promise<ExcalidrawFileMeta> => {
  const metas = await listFiles();
  const fileName = makeUniqueName(
    name?.trim() || appState?.name?.trim() || DEFAULT_FILE_NAME,
    metas,
  );
  const meta = await writeNewFile({
    name: fileName,
    elements,
    appState,
    files,
  });
  setActiveFileId(meta.id);
  return meta;
};

let initInProgress: Promise<{
  files: ExcalidrawFileMeta[];
  activeId: string;
}> | null = null;

export const initFileSystem = (
  initialScene: ExcalidrawSceneData,
): Promise<{ files: ExcalidrawFileMeta[]; activeId: string }> => {
  // React StrictMode runs the mount effect twice; reuse the first run so we
  // don't create two default files at the same time.
  if (initInProgress) {
    return initInProgress;
  }
  initInProgress = initFileSystemInner(initialScene).finally(() => {
    initInProgress = null;
  });
  return initInProgress;
};

const initFileSystemInner = async (
  initialScene: ExcalidrawSceneData,
): Promise<{ files: ExcalidrawFileMeta[]; activeId: string }> => {
  const metas = await listFiles();

  if (!metas.length) {
    const name = initialScene.appState?.name?.trim() || DEFAULT_FILE_NAME;
    const meta = await writeNewFile({
      name,
      elements: initialScene.elements,
      appState: initialScene.appState,
      files: initialScene.files,
    });
    setActiveFileId(meta.id);
    return { files: [meta], activeId: meta.id };
  }

  let activeId = getActiveFileId();
  if (!activeId || !metas.some((meta) => meta.id === activeId)) {
    activeId = metas[0].id;
    setActiveFileId(activeId);
  }

  const syncedActiveId = getSyncedActiveFileId();
  if (!syncedActiveId) {
    setActiveFileId(activeId);
  }

  return { files: metas, activeId };
};

export const saveFileScene = async (
  id: string,
  scene: ExcalidrawSceneData,
): Promise<ExcalidrawFileMeta | null> => {
  const existingMeta = await get<ExcalidrawFileMeta>(id, metaStore);
  if (!existingMeta) {
    return null;
  }

  const name = scene.appState?.name?.trim() || existingMeta.name;
  const now = Date.now();
  const content = createContent({
    elements: scene.elements,
    appState: scene.appState,
    files: scene.files,
    name,
  });
  const meta: ExcalidrawFileMeta = {
    ...existingMeta,
    name,
    updatedAt: now,
    pageCount: countPages(content.elements),
  };

  await set(id, content, contentStore);
  await set(id, meta, metaStore);

  return meta;
};

/**
 * Saves the current scene into the active file. The active file id is read
 * synchronously so a save that was scheduled just before switching files is
 * written to the file that was active when it was scheduled.
 */
export const saveActiveFile = async (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
): Promise<ExcalidrawFileMeta | null> => {
  const activeId = getActiveFileId();
  if (!activeId) {
    return null;
  }
  return saveFileScene(activeId, { elements, appState, files });
};

export const renameFile = async (
  id: string,
  rawName: string,
): Promise<ExcalidrawFileMeta | null> => {
  const name = rawName.trim();
  if (!name) {
    return null;
  }
  const meta = await get<ExcalidrawFileMeta>(id, metaStore);
  if (!meta) {
    return null;
  }
  const nextMeta: ExcalidrawFileMeta = {
    ...meta,
    name,
    updatedAt: Date.now(),
  };
  await set(id, nextMeta, metaStore);
  return nextMeta;
};

export const duplicateFile = async (
  id: string,
): Promise<ExcalidrawFileMeta | null> => {
  const [meta, content, metas] = await Promise.all([
    get<ExcalidrawFileMeta>(id, metaStore),
    get<ExcalidrawFileContent>(id, contentStore),
    listFiles(),
  ]);

  if (!meta) {
    return null;
  }

  const name = makeUniqueName(`${meta.name} copy`, metas);
  const newId = nanoid();
  const now = Date.now();
  const nextContent = createContent({
    elements: content?.elements ?? [],
    appState: { ...(content?.appState ?? {}), name },
    files: content?.files ?? {},
    name,
  });
  const nextMeta: ExcalidrawFileMeta = {
    id: newId,
    name,
    createdAt: now,
    updatedAt: now,
    pageCount: countPages(nextContent.elements),
  };

  await set(newId, nextContent, contentStore);
  await set(newId, nextMeta, metaStore);

  return nextMeta;
};

export const deleteFile = async (id: string): Promise<void> => {
  await Promise.all([del(id, metaStore), del(id, contentStore)]);
};
