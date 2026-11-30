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
  getLineHeight,
  getReadingBackground,
  getReadingPosition,
  getTextScale,
  getTocOpen,
  saveFolder,
  saveLineHeight,
  saveReadingBackground,
  saveReadingPosition,
  saveTextScale,
  saveTocOpen,
  type ReadingPosition,
} from "./settings";
import { isEbook, joinPath } from "./components/books";
import type { FlatTocItem } from "./components/books";
import { FileBrowser, type FileEntry } from "./components/FileBrowser";
import { BookReader } from "./components/BookReader";
import type { FlowMode, LocationDetail } from "./components/BookReader";
import "./App.scss";

// ── app shell: switches between the two screens ────────────────────────────

interface AppState {
  folder: string | null;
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
}

class App extends Component<Record<string, never>, AppState> {
  state: AppState = {
    folder: null,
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
  };

  private position: ReadingPosition = {};
  private positionKey: string | null = null;
  private positionSaveTimer: ReturnType<typeof setTimeout> | undefined;
  private unwatchFolder: (() => void) | null = null;

  componentDidMount() {
    // restore settings from the previous session
    void getFolder().then((path) => {
      if (path) void this.selectFolder(path);
    });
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
  }

  componentWillUnmount() {
    clearTimeout(this.positionSaveTimer);
    this.unwatchFolder?.();
  }

  componentDidUpdate(
    _prevProps: Record<string, never>,
    prevState: AppState,
  ) {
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

  private loadFolder = async (path: string) => {
    try {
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
          } catch (e) {
            console.error("[stat failed]", entry.name, String(e));
            return { ...entry };
          }
        }),
      );
      const sorted = [...enriched].sort(
        (a, b) =>
          Number(!!b.isDirectory) - Number(!!a.isDirectory) ||
          a.name.localeCompare(b.name),
      );
      this.setState({ entries: sorted });
      return true;
    } catch (e) {
      this.setState({ error: String(e) });
      return false;
    }
  };

  private selectFolder = async (path: string) => {
    this.setState({ error: "" });
    if (await this.loadFolder(path)) {
      this.setState({ folder: path });
      await saveFolder(path);
    }
  };

  private pickFolder = async () => {
    this.setState({ error: "" });
    try {
      const path = await openDialog({ directory: true, multiple: false });
      if (typeof path === "string") await this.selectFolder(path);
    } catch (e) {
      this.setState({ error: String(e) });
    }
  };

  private openEntry = async (name: string) => {
    const { folder } = this.state;
    if (!folder || !isEbook(name)) return;
    this.setState({ loading: true, error: "" });
    try {
      const key = joinPath(folder, name);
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
        data = await readFile(key);
        console.log("[openEntry] data:", (data as any).constructor?.name, (data as any).length, Array.from((data as any).slice(0, 8)));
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
    });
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
      flowMode,
      textScale,
      lineHeight,
      readingBackground,
      progress,
      savedPosition,
    } = this.state;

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
            folder={folder}
            entries={entries}
            loading={loading}
            onPickFolder={() => void this.pickFolder()}
            onOpen={(name) => void this.openEntry(name)}
          />
        )}
      </div>
    );
  }
}

export default App;
