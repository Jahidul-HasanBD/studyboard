import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import {
  PlusIcon,
  TrashIcon,
  downloadIcon,
  duplicateSelectionIcon,
  file as fileIcon,
  pencilIcon,
} from "@excalidraw/excalidraw/components/icons";
import {
  restoreAppState,
  restoreElements,
} from "@excalidraw/excalidraw/data/restore";
import clsx from "clsx";
import { useEffect, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { atom, useAtom } from "../app-jotai";
import { LocalData } from "../data/LocalData";
import {
  createFile,
  deleteFile,
  duplicateFile,
  getActiveFileId,
  listFiles,
  loadFile,
  renameFile,
  saveFileScene,
  setActiveFileId,
} from "../data/fileSystem";
import { ensurePageFrames, focusPageFrame, getPageFrames } from "../data/pages";
import { exportSceneToPdfAndDownload, getPdfFileName } from "../data/pdfExport";

import "./FilesDialog.scss";

import type { ExcalidrawFile, ExcalidrawFileMeta } from "../data/fileSystem";

export const fileManagerDialogStateAtom = atom(false);

export const FilesDialog = ({
  excalidrawAPI,
  isCollaborating,
}: {
  excalidrawAPI: ExcalidrawImperativeAPI;
  isCollaborating: boolean;
}) => {
  const [isOpen, setIsOpen] = useAtom(fileManagerDialogStateAtom);
  const [files, setFiles] = useState<ExcalidrawFileMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    const nextFiles = await listFiles();
    setFiles(nextFiles);
    setActiveId(getActiveFileId());
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setError(null);
    setSearch("");
    setEditingId(null);
    setConfirmingDeleteId(null);
    refresh().catch((error) => {
      console.error(error);
      setError("Could not load files.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const close = () => {
    if (!busy) {
      setIsOpen(false);
    }
  };

  const saveCurrentScene = async () => {
    const currentId = getActiveFileId();
    if (!currentId) {
      return;
    }
    await LocalData.flushSave();
    await saveFileScene(currentId, {
      elements: excalidrawAPI.getSceneElements(),
      appState: excalidrawAPI.getAppState(),
      files: excalidrawAPI.getFiles(),
    });
  };

  const applyFileToScene = (file: ExcalidrawFile) => {
    const currentAppState = excalidrawAPI.getAppState();
    const elements = restoreElements(ensurePageFrames(file.elements), null, {
      repairBindings: true,
      deleteInvisibleElements: true,
    });
    const appState = restoreAppState(
      {
        ...file.appState,
        name: file.name,
        theme: currentAppState.theme,
      },
      null,
    );

    setActiveFileId(file.id);

    const binaryFiles = Object.values(file.files || {});
    if (binaryFiles.length) {
      excalidrawAPI.addFiles(binaryFiles);
    }

    excalidrawAPI.updateScene({
      elements,
      appState: {
        ...appState,
        name: file.name,
        openMenu: null,
        openDialog: null,
        selectedElementIds: {},
        isLoading: false,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    excalidrawAPI.history.clear();

    // Start the file at its first A4 page, like opening a document.
    const firstPage = getPageFrames(elements)[0];
    if (firstPage) {
      window.setTimeout(() => {
        focusPageFrame(excalidrawAPI, firstPage, { animate: false });
      }, 0);
    }
  };

  const openFile = async (fileId: string) => {
    if (busy) {
      return;
    }
    if (fileId === getActiveFileId()) {
      setIsOpen(false);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await saveCurrentScene();
      const file = await loadFile(fileId);
      if (!file) {
        setError("This file no longer exists.");
        await refresh();
        return;
      }
      applyFileToScene(file);
      setIsOpen(false);
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not open the file.");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const createNewFile = async () => {
    if (busy || isCollaborating) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveCurrentScene();
      const meta = await createFile();
      const file = await loadFile(meta.id);
      if (!file) {
        setError("Could not create the file.");
        return;
      }
      applyFileToScene(file);
      await refresh();
      setIsOpen(false);
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not create the file.");
    } finally {
      setBusy(false);
    }
  };

  const startRename = (file: ExcalidrawFileMeta) => {
    setEditingId(file.id);
    setEditingName(file.name);
    setConfirmingDeleteId(null);
  };

  const commitRename = async (id: string) => {
    if (editingId !== id) {
      return;
    }
    const name = editingName.trim();
    setEditingId(null);
    if (!name) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const meta = await renameFile(id, name);
      if (!meta) {
        await refresh();
        return;
      }
      if (id === getActiveFileId()) {
        excalidrawAPI.updateScene({
          appState: { name: meta.name },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      await refresh();
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not rename the file.");
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicate = async (fileId: string) => {
    if (busy || isCollaborating) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (fileId === getActiveFileId()) {
        await saveCurrentScene();
      }
      await duplicateFile(fileId);
      await refresh();
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not duplicate the file.");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (file: ExcalidrawFileMeta) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (file.id === getActiveFileId()) {
        await exportSceneToPdfAndDownload({
          name: file.name,
          elements: excalidrawAPI.getSceneElements(),
          appState: excalidrawAPI.getAppState(),
          files: excalidrawAPI.getFiles(),
        });
      } else {
        const stored = await loadFile(file.id);
        if (!stored) {
          setError("This file no longer exists.");
          await refresh();
          return;
        }
        await exportSceneToPdfAndDownload({
          name: stored.name,
          elements: stored.elements,
          appState: stored.appState,
          files: stored.files,
        });
      }
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not create the PDF.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (fileId: string) => {
    if (busy || isCollaborating) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const wasActive = fileId === getActiveFileId();
      if (wasActive) {
        await LocalData.flushSave();
      }
      await deleteFile(fileId);

      if (wasActive) {
        let remaining = await listFiles();
        if (!remaining.length) {
          const meta = await createFile();
          remaining = [meta];
        }
        const nextFile = await loadFile(remaining[0].id);
        if (nextFile) {
          applyFileToScene(nextFile);
        }
      }

      setConfirmingDeleteId(null);
      await refresh();
    } catch (error: any) {
      console.error(error);
      setError(error?.message || "Could not delete the file.");
    } finally {
      setBusy(false);
    }
  };

  const filteredFiles = files.filter((file) =>
    file.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <Dialog size="regular" onCloseRequest={close} title={false}>
      <div className="FilesDialog">
        <div className="FilesDialog__header">
          <h3>My Files</h3>
          <FilledButton
            label="New file"
            icon={PlusIcon}
            onClick={createNewFile}
            disabled={busy || isCollaborating}
          />
        </div>

        {isCollaborating && (
          <div className="FilesDialog__warning">
            Stop live collaboration to manage files.
          </div>
        )}

        <input
          className="FilesDialog__search"
          type="search"
          placeholder="Search files"
          aria-label="Search files"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />

        <div className="FilesDialog__list">
          {filteredFiles.length === 0 ? (
            <div className="FilesDialog__empty">
              {files.length === 0
                ? "No files yet."
                : "No files match your search."}
            </div>
          ) : (
            filteredFiles.map((file) => {
              const isEditing = editingId === file.id;
              const isActive = file.id === activeId;
              return (
                <div
                  key={file.id}
                  className={clsx("FilesDialog__row", {
                    "is-active": isActive,
                  })}
                >
                  <div className="FilesDialog__fileIcon">{fileIcon}</div>
                  <div className="FilesDialog__fileInfo">
                    {isEditing ? (
                      <input
                        className="FilesDialog__renameInput"
                        value={editingName}
                        autoFocus
                        aria-label="File name"
                        disabled={busy}
                        onChange={(event) => setEditingName(event.target.value)}
                        onBlur={() => commitRename(file.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitRename(file.id);
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            setEditingId(null);
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="FilesDialog__name"
                        onClick={() => openFile(file.id)}
                        disabled={busy || isCollaborating}
                        title={`Open ${file.name}`}
                      >
                        {file.name}
                        {isActive && (
                          <span className="FilesDialog__badge">Open</span>
                        )}
                      </button>
                    )}
                    <span className="FilesDialog__date">
                      {typeof file.pageCount === "number"
                        ? `${file.pageCount} ${
                            file.pageCount === 1 ? "page" : "pages"
                          } · `
                        : ""}
                      Updated {new Date(file.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="FilesDialog__actions">
                    {confirmingDeleteId === file.id ? (
                      <>
                        <span className="FilesDialog__confirmText">
                          Delete?
                        </span>
                        <button
                          type="button"
                          className="FilesDialog__textButton is-danger"
                          onClick={() => handleDelete(file.id)}
                          disabled={busy || isCollaborating}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="FilesDialog__textButton"
                          onClick={() => setConfirmingDeleteId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <a
                          className="FilesDialog__pdfLink"
                          href="#download-pdf"
                          role="button"
                          download={getPdfFileName(file.name)}
                          title={`Download ${file.name} as PDF`}
                          aria-label={`Download ${file.name} as PDF`}
                          aria-disabled={busy}
                          onClick={(event) => {
                            event.preventDefault();
                            if (busy) {
                              return;
                            }
                            void handleDownloadPdf(file);
                          }}
                        >
                          {downloadIcon}
                          <span>PDF</span>
                        </a>
                        <button
                          type="button"
                          className="FilesDialog__iconButton"
                          title="Rename file"
                          aria-label={`Rename ${file.name}`}
                          onClick={() => startRename(file)}
                          disabled={busy || isCollaborating}
                        >
                          {pencilIcon}
                        </button>
                        <button
                          type="button"
                          className="FilesDialog__iconButton"
                          title="Duplicate file"
                          aria-label={`Duplicate ${file.name}`}
                          onClick={() => handleDuplicate(file.id)}
                          disabled={busy || isCollaborating}
                        >
                          {duplicateSelectionIcon}
                        </button>
                        <button
                          type="button"
                          className="FilesDialog__iconButton is-danger"
                          title="Delete file"
                          aria-label={`Delete ${file.name}`}
                          onClick={() => {
                            setConfirmingDeleteId(file.id);
                            setEditingId(null);
                          }}
                          disabled={busy || isCollaborating}
                        >
                          {TrashIcon}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {error && <div className="FilesDialog__error">{error}</div>}
      </div>
    </Dialog>
  );
};
