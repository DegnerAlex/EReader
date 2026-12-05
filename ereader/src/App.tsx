// Copyright 2026 Alex Degner (alex@ergofox.me)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { Component } from "preact/compat";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { readFile, readDir, stat, watchImmediate } from "@tauri-apps/plugin-fs";
import { Notification } from "react-bulma-components";
import {
  getFolder,
  getFolderHandle,
  getLineHeight,
  getNameSort,
  getReadingBackground,
  getReadingPosition,
  getTextScale,
  getTocOpen,
  getDateSort,
  getDeepScan,
  getTranslateLang,
  getLlmModel,
  saveFolder,
  saveFolderHandle,
  saveLineHeight,
  saveNameSort,
  saveReadingBackground,
  saveReadingPosition,
  saveDateSort,
  saveDeepScan,
  saveTextScale,
  saveTocOpen,
  saveTranslateLang,
  saveLlmModel,
  type ReadingPosition,
} from "./settings";
import { isEbook, joinPath } from "./components/books";
import type { FlatTocItem } from "./components/books";
import type { SortDir } from "./components/FileBrowser";
import { FileBrowser, type FileEntry } from "./components/FileBrowser";
import { TRANSLATE_LANGUAGES } from "./components/SelectionActions";
import {
  isMobile,
  pickFolder,
  scopedReadDir,
  scopedReadFile,
  forgetFolder,
  type FolderHandle,
} from "./storage";
import { BookReader } from "./components/BookReader";
import type { FlowMode, LocationDetail } from "./components/BookReader";
import { ModelPicker } from "./components/ModelPicker";
import { DEFAULT_LLM_MODEL, llmStatus } from "./components/BookReader/llm";
import "./App.scss";

// browser / device flavor is fixed for the whole session
const mobile = isMobile();

// ── app shell: switches between the two screens ────────────────────────────

interface AppState {
  folder: string | null;
  // mobile: display name of the picked root folder
  folderName: string | null;
  entries: FileEntry[];
  session: { name: string; data: Uint8Array } | null;
  toc: FlatTocItem[];
  tocOpen: boolean;
  controlsOpen: boolean;
  progress: number;
  flowMode: FlowMode;
  textScale: number;
  lineHeight: number;
  readingBackground: string;
  savedPosition: ReadingPosition | null;
  loading: boolean;
  error: string;
  nameSort: SortDir;
  dateSort: SortDir;
  deepScan: boolean;
  translateLang: string;
  // on-device LLM selected in the model picker
  llmModel: string;
  modelPickerOpen: boolean;
}

class App extends Component<Record<string, never>, AppState> {
  state: AppState = {
    folder: null,
    folderName: null,
    entries: [],
    session: null,
    toc: [],
    tocOpen: false,
    controlsOpen: false,
    progress: 0,
    flowMode: "scrolled",
    textScale: 1,
    lineHeight: 1.6,
    readingBackground: "#ffffff",
    savedPosition: null,
    loading: false,
    error: "",
    nameSort: "asc",
    dateSort: "off",
    deepScan: false,
    translateLang: "English",
    llmModel: DEFAULT_LLM_MODEL,
    modelPickerOpen: false,
  };

  private position: ReadingPosition = {};
  private positionKey: string | null = null;
  private positionSaveTimer: ReturnType<typeof setTimeout> | undefined;
  private unwatchFolder: (() => void) | null = null;
  private rawEntries: FileEntry[] = [];
  // the library root chosen via the dialog; navigation never goes above it
  private rootFolder: string | null = null;
  // mobile: id of the picked scoped-storage root
  private rootFolderId: string | null = null;

  private dismissSplash = () => {
    const el = document.getElementById("splash");
    if (!el) return;
    el.classList.add("splash-hide");
    setTimeout(() => el.remove(), 400);
  };

  componentDidMount() {
    // the app shell is rendered: dismiss the static splash screen
    this.dismissSplash();
    // hardware back on Android: close the reader when a book is open,
    // otherwise the native side moves the task to the background
    (window as any).__androidBackHandler = () => {
      if (this.state.session) {
        this.closeBook();
        return true;
      }
      return false;
    };
    // restore settings from the previous session
    if (mobile) {
      void getFolderHandle().then((ref) => {
        if (ref) {
          this.rootFolderId = ref.id;
          this.setState({ folderName: ref.name, folder: "" });
          void this.loadFolder("");
        }
      });
    } else {
      void getFolder().then((path) => {
        if (path) {
          this.rootFolder = path;
          void this.selectFolder(path, true);
        }
      });
    }
    void getTextScale().then((scale) => {
      if (scale && scale >= 0.5 && scale <= 3) this.setState({ textScale: scale });
    });
    void getLineHeight().then((value) => {
      if (value && value >= 1.0 && value <= 3.0) this.setState({ lineHeight: value });
    });
    void getReadingBackground().then((value) => {
      if (value) this.setState({ readingBackground: value });
    });
    void getTocOpen().then((open) => {
      if (open != null) this.setState({ tocOpen: open });
    });
    void getNameSort().then((value) => this.setState({ nameSort: value }));
    void getDateSort().then((value) => this.setState({ dateSort: value }));
    void getDeepScan().then((value) => this.setState({ deepScan: value }));
    void getTranslateLang().then((lang) => {
      // only accept languages the picker actually offers
      if (lang && TRANSLATE_LANGUAGES.includes(lang)) {
        this.setState({translateLang: lang});
      }
    });
    void this.initLlmModel();
  }

  // restore the chosen model; if it is not on disk yet, open the picker so
  // the first start asks which model to download and use
  private initLlmModel = async () => {
    let model = DEFAULT_LLM_MODEL;
    try {
      const saved = await getLlmModel();
      if (saved) model = saved;
    } catch {
      // store unavailable: keep the default
    }
    this.setState({ llmModel: model });
    try {
      const status = await llmStatus();
      // a stale/unknown id from an older build falls back to a real model
      if (status.models.length && !status.models.some((item) => item.id === model)) {
        model = status.models[0].id;
        this.setState({ llmModel: model });
        void saveLlmModel(model);
      }
      const selectedDownloaded = status.models.some(
        (item) => item.id === model && item.downloaded,
      );
      if (!selectedDownloaded) this.setState({ modelPickerOpen: true });
    } catch (e) {
      console.error("llm_status failed", e);
    }
  };

  private chooseLlmModel = (id: string) => {
    this.setState({ llmModel: id });
    void saveLlmModel(id);
  };

  componentWillUnmount() {
    clearTimeout(this.positionSaveTimer);
    this.unwatchFolder?.();
    delete (window as any).__androidBackHandler;
  }

  componentDidUpdate(
    _prevProps: Record<string, never>,
    prevState: AppState,
  ) {
    // SAF trees have no change notifications; skip watching on mobile
    if (mobile) return;
    // watch the current folder so new/removed files show up on their own
    if (this.state.folder !== prevState.folder) {
      this.unwatchFolder?.();
      this.unwatchFolder = null;
      const folder = this.state.folder;
      if (!folder) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const debouncedReload = () => {
        clearTimeout(timer);
        timer = setTimeout(() => void this.loadFolder(folder), 300);
      };
      watchImmediate(folder, debouncedReload)
        .then((stop) => {
          if (this.state.folder === folder) this.unwatchFolder = stop;
          else stop();
        })
        .catch((e) => console.error("folder watch failed", e));
    }
  }

  private loadFolder = async (path: string, deep = this.state.deepScan) => {
    try {
      if (deep) {
        // recursive library view: scan everything below the root
        this.rawEntries = await this.scanRecursive(path);
        this.applySorting();
        return true;
      }
      if (mobile) {
        // path is relative to the picked root ("": the root itself)
        if (!this.rootFolderId) return false;
        const list = await scopedReadDir(this.rootFolderId, path || undefined);
        this.rawEntries = list.map((entry) => ({
          name: entry.name,
          path: entry.path,
          isDirectory: entry.isDir,
          size: entry.size ?? undefined,
          mtime:
            entry.lastModified != null
              ? new Date(entry.lastModified)
              : undefined,
        }));
        this.applySorting();
        return true;
      }
      const list = await readDir(path);
      // enrich with file size and modification time
      const enriched = await Promise.all(
        list.map(async (entry) => {
          if (entry.isDirectory) return { ...entry };
          try {
            const info = await stat(joinPath(path, entry.name));
            return {
              ...entry,
              size: info.size,
              mtime: info.mtime ?? undefined,
            };
          } catch {
            return { ...entry };
          }
        }),
      );
      this.rawEntries = enriched;
      this.applySorting();
      return true;
    } catch (e) {
      this.setState({ error: String(e) });
      return false;
    }
  };

  // depth-first walk of the folder tree, books only (relative names shown)
  private scanRecursive = async (root: string): Promise<FileEntry[]> => {
    const out: FileEntry[] = [];
    if (mobile) {
      if (!this.rootFolderId) return out;
      // root: "" / inner: "sub/dir"; entry.path is relative to the root
      const queue: string[] = [root];
      while (queue.length) {
        const dir = queue.shift() as string;
        let list;
        try {
          list = await scopedReadDir(this.rootFolderId, dir || undefined);
        } catch {
          continue; // unreadable subtree, skip it
        }
        for (const entry of list) {
          if (entry.isDir) {
            queue.push(entry.path);
            continue;
          }
          if (!isEbook(entry.name)) continue;
          out.push({
            name: entry.path,
            path: entry.path,
            size: entry.size ?? undefined,
            mtime:
              entry.lastModified != null
                ? new Date(entry.lastModified)
                : undefined,
          });
        }
      }
      return out;
    }
    const queue: string[] = [root];
    while (queue.length) {
      const dir = queue.shift() as string;
      let list;
      try {
        list = await readDir(dir);
      } catch {
        continue; // unreadable subtree, skip it
      }
      for (const entry of list) {
        const full = joinPath(dir, entry.name);
        if (entry.isDirectory) {
          queue.push(full);
          continue;
        }
        if (!isEbook(entry.name)) continue;
        let size: number | undefined;
        let mtime: Date | undefined;
        try {
          const info = await stat(full);
          size = info.size;
          mtime = info.mtime ?? undefined;
        } catch {
          // keep the file even if stat fails
        }
        out.push({
          name: full.slice(root.length + 1),
          size,
          mtime,
        });
      }
    }
    return out;
  };

  private toggleDeepScan = async () => {
    const next = !this.state.deepScan;
    this.setState({ deepScan: next });
    void saveDeepScan(next);
    const { folder } = this.state;
    if (!folder) return;
    this.setState({ loading: true });
    if (next) {
      this.rawEntries = await this.scanRecursive(folder);
      this.applySorting();
    } else {
      await this.loadFolder(folder, false);
    }
    this.setState({ loading: false });
  };

  private selectFolder = async (path: string, isRoot = false) => {
    this.setState({ error: "" });
    if (await this.loadFolder(path)) {
      this.setState({ folder: path });
      // only the folder the user picked is the library root; plain
      // navigation must not overwrite it
      if (isRoot && !mobile) await saveFolder(path);
    }
  };

  private pickFolder = async () => {
    this.setState({ error: "" });
    if (mobile) {
      // SAF document tree picker; the picked handle persists on the
      // native side and is mirrored into the settings store
      try {
        const oldId = this.rootFolderId;
        const handle: FolderHandle | null = await pickFolder();
        if (!handle) return; // user cancelled
        this.rootFolderId = handle.id;
        this.setState({
          folderName: handle.name ?? "",
          folder: "",
          error: "",
        });
        await saveFolderHandle({ id: handle.id, name: handle.name ?? "" });
        if (oldId && oldId !== handle.id) {
          await forgetFolder(oldId).catch(() => undefined);
        }
        await this.loadFolder("");
      } catch (e) {
        this.setState({ error: "pickFolder: " + String(e) });
      }
      return;
    }
    try {
      const path = await openDialog({ directory: true, multiple: false });
      if (typeof path === "string") {
        this.rootFolder = path;
        await this.selectFolder(path, true);
      }
    } catch (e) {
      this.setState({ error: String(e) });
    }
  };

  // the parent of the current folder, or null when it is outside the
  // library root (or the current folder is the root itself)
  private parentWithinRoot = (): string | null => {
    const { folder } = this.state;
    if (mobile) {
      // folder holds a path relative to the picked root; "" is the root
      if (!this.rootFolderId || folder == null) return null;
      const trimmed = folder.replace(/\/+$/, "");
      if (!trimmed) return null;
      const idx = trimmed.lastIndexOf("/");
      return idx <= 0 ? "" : trimmed.slice(0, idx);
    }
    const root = this.rootFolder;
    if (!folder || !root) return null;
    const trimmed = folder.replace(/\/+$/, "");
    const idx = trimmed.lastIndexOf("/");
    if (idx <= 0) return null;
    const parent = trimmed.slice(0, idx);
    const normRoot = root.replace(/\/+$/, "");
    if (parent !== normRoot && !parent.startsWith(normRoot + "/")) return null;
    return parent;
  };

  private goUp = async () => {
    const parent = this.parentWithinRoot();
    if (parent === null) return;
    await this.selectFolder(parent);
  };

  private openEntry = async (name: string) => {
    const { folder } = this.state;
    const dir = folder ?? "";
    if (!mobile && !dir) return;
    // directories act as navigation: descend into them
    const entry = this.rawEntries.find((e) => e.name === name);
    if (entry?.isDirectory) {
      if (mobile) {
        const rel = dir ? `${dir}/${entry.name}` : entry.name;
        await this.selectFolder(rel);
      } else {
        await this.selectFolder(joinPath(dir, entry.name));
      }
      return;
    }
    if (!isEbook(name)) return;
    this.setState({ loading: true, error: "" });
    try {
      // mobile: unique key per scoped folder + relative path
      const key =
        mobile && entry?.path
          ? `${this.rootFolderId}/${entry.path}`
          : joinPath(dir, name);
      let position: ReadingPosition | null;
      try {
        position = await getReadingPosition(key);
      } catch (err) {
        throw new Error("getReadingPosition: " + String(err));
      }
      this.position = position ?? {};
      this.positionKey = key;
      this.setState({ savedPosition: position ?? null });
      let data: Uint8Array;
      try {
        if (mobile && entry?.path) {
          data = await scopedReadFile(this.rootFolderId as string, entry.path);
        } else {
          data = await readFile(key);
        }
      } catch (err) {
        throw new Error("readFile: " + String(err));
      }
      this.setState({ session: { name, data } });
    } catch (e) {
      this.setState({ error: "openEntry: " + String((e as Error)?.stack ?? e) });
    } finally {
      this.setState({ loading: false });
    }
  };

  private closeBook = () => {
    if (this.positionKey) {
      void saveReadingPosition(this.positionKey, this.position);
    }
    this.positionKey = null;
    this.setState({
      session: null,
      toc: [],
      progress: 0,
      // the model dialog belongs to the reader session
      modelPickerOpen: false,
    });
  };

  // folders first, then files by the active tri-state sort key
  //
  // the sort keys are passed in explicitly: `setState` only writes
  // `_nextState` in preact, `this.state` is refreshed by the next render.
  // Reading it right after a `setState` would sort by the previous key.
  private applySorting = (nameSort = this.state.nameSort, dateSort = this.state.dateSort) => {
    const byName = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name);
    const byDate = (a: FileEntry, b: FileEntry) => {
      const at = a.mtime ? a.mtime.getTime() : 0;
      const bt = b.mtime ? b.mtime.getTime() : 0;
      return at - bt;
    };
    const sorted = [...this.rawEntries].sort((a, b) => {
      const dirsFirst = Number(!!b.isDirectory) - Number(!!a.isDirectory);
      if (dirsFirst !== 0) return dirsFirst;
      if (nameSort === "asc") return byName(a, b);
      if (nameSort === "desc") return byName(b, a);
      if (dateSort === "asc") return byDate(a, b);
      if (dateSort === "desc") return byDate(b, a);
      return byName(a, b);
    });
    this.setState({ entries: sorted });
  };

  private cycleNameSort = () => {
    const next =
      this.state.nameSort === "off"
        ? "asc"
        : this.state.nameSort === "asc"
          ? "desc"
          : "off";
    this.setState({ nameSort: next, dateSort: "off" });
    void saveNameSort(next);
    // sort with the NEW keys, not with the ones still pending in state
    this.applySorting(next, "off");
  };

  private cycleDateSort = () => {
    const next =
      this.state.dateSort === "off"
        ? "asc"
        : this.state.dateSort === "asc"
          ? "desc"
          : "off";
    this.setState({ nameSort: "off", dateSort: next });
    void saveDateSort(next);
    this.applySorting("off", next);
  };

  private handleRelocate = (detail: LocationDetail) => {
    this.setState({
      progress: Math.round((detail.fraction ?? 0) * 100),
    });
    this.position = {
      cfi: detail.cfi ?? this.position.cfi,
      fraction: detail.fraction ?? this.position.fraction,
    };
    clearTimeout(this.positionSaveTimer);
    this.positionSaveTimer = setTimeout(() => {
      if (this.positionKey) {
        void saveReadingPosition(this.positionKey, this.position);
      }
    }, 1500);
  };

  render() {
    const {
      error,
      session,
      folder,
      entries,
      loading,
      toc,
      tocOpen,
      controlsOpen,
      nameSort,
      dateSort,
      deepScan,
      flowMode,
      textScale,
      lineHeight,
      readingBackground,
      progress,
      savedPosition,
      translateLang,
      llmModel,
      modelPickerOpen,
    } = this.state;
    // top bar shows the picked root name + the relative dir on mobile
    const folderDisplay = mobile
      ? [this.state.folderName, folder].filter(Boolean).join("/") || null
      : folder;

    return (
      <div className="app">
        {error && (
          <Notification color="danger" className="app-error">
            {error}
          </Notification>
        )}

        {session ? (
          <BookReader
            session={session}
            savedPosition={savedPosition}
            toc={toc}
            tocOpen={tocOpen}
            controlsOpen={controlsOpen}
            flowMode={flowMode}
            textScale={textScale}
            lineHeight={lineHeight}
            readingBackground={readingBackground}
            progress={progress}
            translateLang={translateLang}
            llmModel={llmModel}
            onOpenModelPicker={() => this.setState({ modelPickerOpen: true })}
            onTranslateLang={(lang) => {
              this.setState({ translateLang: lang });
              void saveTranslateLang(lang);
            }}
            onToggleToc={() => {
              const next = !tocOpen;
              this.setState({ tocOpen: next });
              void saveTocOpen(next);
            }}
            onToggleControls={() =>
              this.setState({ controlsOpen: !controlsOpen })
            }
            onToggleFlow={() =>
              this.setState({
                flowMode: flowMode === "scrolled" ? "paginated" : "scrolled",
              })
            }
            onClose={this.closeBook}
            onTextScale={(scale) => {
              this.setState({ textScale: scale });
              void saveTextScale(scale);
            }}
            onLineHeight={(value) => {
              this.setState({ lineHeight: value });
              void saveLineHeight(value);
            }}
            onReadingBackground={(value) => {
              this.setState({ readingBackground: value });
              void saveReadingBackground(value);
            }}
            onLoaded={(tocItems) => {
              this.setState({ toc: tocItems });
            }}
            onRelocate={this.handleRelocate}
            onError={(message) => this.setState({ error: message })}
          />
        ) : (
          <FileBrowser
            folder={folderDisplay}
            entries={entries}
            loading={loading}
            nameSort={nameSort}
            dateSort={dateSort}
            deepScan={deepScan}
            onPickFolder={() => void this.pickFolder()}
            onCycleNameSort={this.cycleNameSort}
            onCycleDateSort={this.cycleDateSort}
            onToggleDeepScan={() => void this.toggleDeepScan()}
            canGoUp={this.parentWithinRoot() != null}
            onGoUp={() => void this.goUp()}
            onOpen={(name) => void this.openEntry(name)}
          />
        )}

        <ModelPicker
          open={modelPickerOpen}
          selected={llmModel}
          onSelect={this.chooseLlmModel}
          onClose={() => this.setState({ modelPickerOpen: false })}
        />
      </div>
    );
  }
}

export default App;
