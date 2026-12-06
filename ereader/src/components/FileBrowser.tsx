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

// Screen 1: the library. Owns everything folder- and file-tree related:
// picking the library root (desktop dialog / mobile SAF), listing and
// watching the current folder, the recursive deep scan, sorting and opening
// entries. Directories navigate; an ebook is read here and handed to the
// app shell as a complete reading session.

import {Component} from "preact/compat";
import {open as openDialog} from "@tauri-apps/plugin-dialog";
import {readFile, readDir, stat, watchImmediate} from "@tauri-apps/plugin-fs";
import {FaArrowTurnUp} from "react-icons/fa6";
import {isEbook, joinPath} from "./books";
import type {ReadingSession} from "./BookReader";
import {
    getDeepScan,
    getDateSort,
    getFolder,
    getFolderHandle,
    getNameSort,
    saveDeepScan,
    saveDateSort,
    saveFolder,
    saveFolderHandle,
    saveNameSort,
} from "../settings";
import {
    forgetFolder,
    isMobile,
    pickFolder,
    scopedReadDir,
    scopedReadFile,
    type FolderHandle,
} from "../storage";
import {FileTopbar} from "./FileBrowser/FileTopbar";
import {FileRow} from "./FileBrowser/FileRow";
import {FileWelcome} from "./FileBrowser/FileWelcome";
import "./FileBrowser.scss";

// browser / device flavor is fixed for the whole session
const mobile = isMobile();

export interface FileEntry {
    name: string;
    isDirectory?: boolean;
    size?: number;
    mtime?: Date;
    // mobile (scoped storage): relative path within the picked root folder
    path?: string;
}

export type SortDir = "off" | "asc" | "desc";

export interface FileBrowserProps {
    /** a fully read ebook: the app shell switches to the reader screen */
    onOpenBook: (session: ReadingSession) => void;
    /** surface an error in the app-level notification */
    onError: (message: string) => void;
}

interface FileBrowserState {
    // the current folder; desktop: absolute path, mobile: path relative to
    // the picked root ("" is the root itself)
    folder: string | null;
    // mobile: display name of the picked root folder
    folderName: string | null;
    entries: FileEntry[];
    loading: boolean;
    nameSort: SortDir;
    dateSort: SortDir;
    deepScan: boolean;
    // long-press tooltip: the full name plus the viewport rect of its row
    tip: {
        name: string;
        left: number;
        right: number;
        top: number;
        bottom: number;
    } | null;
}

// sort comparators, shared by the flat list and the recursive scan
const byName = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name);
const byDate = (a: FileEntry, b: FileEntry) =>
    (a.mtime?.getTime() ?? 0) - (b.mtime?.getTime() ?? 0);

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;
const TOOLTIP_MS = 2600;
const TOOLTIP_GAP = 6;
const TOOLTIP_EDGE = 8;

export class FileBrowser extends Component<FileBrowserProps, FileBrowserState> {
    state: FileBrowserState = {
        folder: null,
        folderName: null,
        entries: [],
        loading: false,
        nameSort: "asc",
        dateSort: "off",
        deepScan: false,
        tip: null,
    };

    private unwatchFolder: (() => void) | null = null;
    private rawEntries: FileEntry[] = [];
    // the library root chosen via the dialog; navigation never goes above it
    private rootFolder: string | null = null;
    // mobile: id of the picked scoped-storage root
    private rootFolderId: string | null = null;

    private pressTimer: ReturnType<typeof setTimeout> | null = null;
    private tipTimer: ReturnType<typeof setTimeout> | null = null;
    private pressOrigin = {x: 0, y: 0};
    // a long press is followed by a click on release; open nothing in that case
    private suppressOpen = false;

    componentDidMount() {
        // capture phase: the list scrolls itself, so a scroll does not bubble
        window.addEventListener("scroll", this.hideTip, true);
        window.addEventListener("resize", this.hideTip);
        document.addEventListener("pointerdown", this.onDocumentPress);
        this.restoreLibrary();
    }

    componentWillUnmount() {
        window.removeEventListener("scroll", this.hideTip, true);
        window.removeEventListener("resize", this.hideTip);
        document.removeEventListener("pointerdown", this.onDocumentPress);
        this.unwatchFolder?.();
        this.cancelTimer("pressTimer");
        this.cancelTimer("tipTimer");
    }

    // restore the library root and the view settings from the previous session
    private restoreLibrary() {
        if (mobile) {
            void getFolderHandle().then((ref) => {
                if (ref) {
                    this.rootFolderId = ref.id;
                    this.setState({folderName: ref.name, folder: ""});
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
        void getNameSort().then((value) => this.setState({nameSort: value}));
        void getDateSort().then((value) => this.setState({dateSort: value}));
        void getDeepScan().then((value) => this.setState({deepScan: value}));
    }

    componentDidUpdate(_prevProps: FileBrowserProps, prevState: FileBrowserState) {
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

    // one listing API for both platforms. Mobile entries come from the scoped
    // storage plugin with their metadata included; desktop entries are read
    // with readDir and enriched in parallel (a failed stat keeps the bare
    // entry — the row just shows less)
    private readEntries = async (dir: string): Promise<FileEntry[]> => {
        if (mobile) {
            if (!this.rootFolderId) return [];
            const list = await scopedReadDir(this.rootFolderId, dir || undefined);
            return list.map((entry) => ({
                name: entry.name,
                path: entry.path,
                isDirectory: entry.isDir,
                size: entry.size ?? undefined,
                mtime:
                    entry.lastModified != null ? new Date(entry.lastModified) : undefined,
            }));
        }
        const list = await readDir(dir);
        return Promise.all(
            list.map(async (entry) => {
                if (entry.isDirectory) return {...entry};
                try {
                    const info = await stat(joinPath(dir, entry.name));
                    return {
                        ...entry,
                        size: info.size,
                        mtime: info.mtime ?? undefined,
                    };
                } catch {
                    return {...entry};
                }
            }),
        );
    };

    private loadFolder = async (path: string, deep = this.state.deepScan) => {
        try {
            if (deep) {
                // recursive library view: scan everything below the root
                this.rawEntries = await this.scanRecursive(path);
                this.applySorting();
                return true;
            }
            if (mobile && !this.rootFolderId) return false;
            this.rawEntries = await this.readEntries(path);
            this.applySorting();
            return true;
        } catch (e) {
            this.props.onError(String(e));
            return false;
        }
    };

    // depth-first walk of the folder tree, books only (relative names shown)
    private scanRecursive = async (root: string): Promise<FileEntry[]> => {
        if (mobile && !this.rootFolderId) return [];
        const out: FileEntry[] = [];
        const queue: string[] = [root];
        while (queue.length) {
            const dir = queue.shift() as string;
            let list: FileEntry[];
            try {
                list = await this.readEntries(dir);
            } catch {
                continue; // unreadable subtree, skip it
            }
            for (const entry of list) {
                if (entry.isDirectory) {
                    queue.push(this.childPath(dir, entry.name));
                    continue;
                }
                if (!isEbook(entry.name)) continue;
                out.push({
                    name: mobile ? entry.path ?? entry.name : this.childPath(dir, entry.name).slice(root.length + 1),
                    path: entry.path,
                    size: entry.size,
                    mtime: entry.mtime,
                });
            }
        }
        return out;
    };

    // mobile navigates with paths relative to the picked root, desktop with
    // absolute paths — one join for both
    private childPath = (dir: string, name: string) =>
        mobile ? (dir ? `${dir}/${name}` : name) : joinPath(dir, name);

    private toggleDeepScan = async () => {
        const next = !this.state.deepScan;
        this.setState({deepScan: next});
        void saveDeepScan(next);
        const {folder} = this.state;
        if (!folder) return;
        this.setState({loading: true});
        if (next) {
            this.rawEntries = await this.scanRecursive(folder);
            this.applySorting();
        } else {
            await this.loadFolder(folder, false);
        }
        this.setState({loading: false});
    };

    private selectFolder = async (path: string, isRoot = false) => {
        this.props.onError("");
        if (await this.loadFolder(path)) {
            this.setState({folder: path});
            // only the folder the user picked is the library root; plain
            // navigation must not overwrite it
            if (isRoot && !mobile) await saveFolder(path);
        }
    };

    private pickFolder = async () => {
        this.props.onError("");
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
                });
                await saveFolderHandle({id: handle.id, name: handle.name ?? ""});
                if (oldId && oldId !== handle.id) {
                    await forgetFolder(oldId).catch(() => undefined);
                }
                await this.loadFolder("");
            } catch (e) {
                this.props.onError("pickFolder: " + String(e));
            }
            return;
        }
        try {
            const path = await openDialog({directory: true, multiple: false});
            if (typeof path === "string") {
                this.rootFolder = path;
                await this.selectFolder(path, true);
            }
        } catch (e) {
            this.props.onError(String(e));
        }
    };

    // the parent of the current folder, or null when it is outside the
    // library root (or the current folder is the root itself)
    private parentWithinRoot = (): string | null => {
        const {folder} = this.state;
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
        const {folder} = this.state;
        const dir = folder ?? "";
        if (!mobile && !dir) return;
        // directories act as navigation: descend into them
        const entry = this.rawEntries.find((e) => e.name === name);
        if (entry?.isDirectory) {
            await this.selectFolder(this.childPath(dir, entry.name));
            return;
        }
        if (!isEbook(name)) return;
        this.props.onError("");
        this.setState({loading: true});
        try {
            // mobile: unique key per scoped folder + relative path
            const key =
                mobile && entry?.path
                    ? `${this.rootFolderId}/${entry.path}`
                    : this.childPath(dir, name);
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
            // the session is complete: the app shell only switches the screen and
            // the reader loads/saves the position under the key
            this.props.onOpenBook({name, data, positionKey: key});
        } catch (e) {
            this.props.onError("openEntry: " + String((e as Error)?.stack ?? e));
        } finally {
            this.setState({loading: false});
        }
    };

    // folders first, then files by the active tri-state sort key
    //
    // the sort keys are passed in explicitly: `setState` only writes
    // `_nextState` in preact, `this.state` is refreshed by the next render.
    // Reading it right after a `setState` would sort by the previous key.
    private applySorting = (nameSort = this.state.nameSort, dateSort = this.state.dateSort) => {
        const sorted = [...this.rawEntries].sort((a, b) => {
            const dirsFirst = Number(!!b.isDirectory) - Number(!!a.isDirectory);
            if (dirsFirst !== 0) return dirsFirst;
            if (nameSort === "asc") return byName(a, b);
            if (nameSort === "desc") return byName(b, a);
            if (dateSort === "asc") return byDate(a, b);
            if (dateSort === "desc") return byDate(b, a);
            return byName(a, b);
        });
        this.setState({entries: sorted});
    };

    // tri-state cycle for one sort key; switching a key resets the other one
    private cycleSort = (key: "name" | "date") => {
        const isName = key === "name";
        const current = isName ? this.state.nameSort : this.state.dateSort;
        const next: SortDir = current === "off" ? "asc" : current === "asc" ? "desc" : "off";
        const nameSort: SortDir = isName ? next : "off";
        const dateSort: SortDir = isName ? "off" : next;
        this.setState({nameSort, dateSort});
        void (isName ? saveNameSort(nameSort) : saveDateSort(dateSort));
        // sort with the NEW keys, not with the ones still pending in state
        this.applySorting(nameSort, dateSort);
    };

    // stable per-key handlers: the buttons pass no argument, and forwarding
    // the click event into cycleSort would select the wrong key
    private cycleNameSort = () => this.cycleSort("name");
    private cycleDateSort = () => this.cycleSort("date");

    // the async browser handlers return promises the DOM ignores, so the
    // void-wrapping keeps their signatures void
    private handlePickFolder = () => {
        void this.pickFolder();
    };

    private handleToggleDeepScan = () => {
        void this.toggleDeepScan();
    };

    private handleGoUp = () => {
        void this.goUp();
    };

    // stop a pending timer and clear its slot
    private cancelTimer(timer: "pressTimer" | "tipTimer") {
        if (this[timer] !== null) {
            clearTimeout(this[timer]);
            this[timer] = null;
        }
    }

    private onDocumentPress = () => {
        // any new press dismisses a visible tooltip; the press itself still works
        this.hideTip();
    };

    private hideTip = () => {
        this.cancelTimer("tipTimer");
        if (this.state.tip) this.setState({tip: null});
    };

    private beginPress = (e: PointerEvent, name: string) => {
        // touch and pen only: with a mouse the native `title` tooltip covers it,
        // and a held mouse button would otherwise pop the bubble by accident
        if (e.pointerType === "mouse") return;
        this.cancelTimer("pressTimer");
        this.suppressOpen = false;
        this.pressOrigin = {x: e.clientX, y: e.clientY};
        const row = e.currentTarget as HTMLElement;
        this.pressTimer = setTimeout(() => {
            this.pressTimer = null;
            this.suppressOpen = true;
            const rect = row.getBoundingClientRect();
            this.cancelTimer("tipTimer");
            this.setState({
                tip: {
                    name,
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                },
            });
            this.tipTimer = setTimeout(this.hideTip, TOOLTIP_MS);
        }, LONG_PRESS_MS);
    };

    // moving the finger cancels the press: this is a scroll, not a long press
    private trackPress = (e: PointerEvent) => {
        if (this.pressTimer === null) return;
        if (
            Math.abs(e.clientX - this.pressOrigin.x) > LONG_PRESS_SLOP ||
            Math.abs(e.clientY - this.pressOrigin.y) > LONG_PRESS_SLOP
        ) {
            this.cancelTimer("pressTimer");
        }
    };

    private endPress = () => {
        this.cancelTimer("pressTimer");
    };

    private openRow = (name: string) => {
        if (this.suppressOpen) {
            // release after a long press: keep the tooltip, open nothing
            this.suppressOpen = false;
            return;
        }
        this.hideTip();
        void this.openEntry(name);
    };

    // clamp the bubble into the viewport and flip it above the row near the
    // bottom edge; measured after render, so long names wrap first
    private placeTip = (el: HTMLDivElement | null) => {
        const tip = this.state.tip;
        if (!el || !tip) return;
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const center = (tip.left + tip.right) / 2;
        const left = Math.min(
            Math.max(center, TOOLTIP_EDGE + w / 2),
            vw - TOOLTIP_EDGE - w / 2,
        );
        let top = tip.bottom + TOOLTIP_GAP;
        let shift = 0;
        if (top + h > vh - TOOLTIP_EDGE) {
            // too low for a bubble below: place it above the row
            top = Math.max(tip.top - TOOLTIP_GAP, TOOLTIP_EDGE + h);
            shift = -100;
        }
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.transform = `translate(-50%, ${shift}%)`;
    };

    private renderList() {
        const {folder, entries, deepScan} = this.state;
        if (folder === null) return <FileWelcome/>;
        return (
            <div className="file-list">
                {/* jump to the parent folder, hidden at the library root
            and in the recursive library view */}
                {!deepScan && this.parentWithinRoot() != null && (
                    <div
                        className="file-row parent-row"
                        title="Go up one level"
                        onClick={this.handleGoUp}
                    >
            <span className="file-icon">
              <FaArrowTurnUp/>
            </span>
                        <span className="file-text">
              <span className="file-row-name">..</span>
            </span>
                    </div>
                )}
                {entries.map((entry) => (
                    <FileRow
                        key={entry.name}
                        entry={entry}
                        onOpen={() => this.openRow(entry.name)}
                        onPressStart={(e) => this.beginPress(e, entry.name)}
                        onPressMove={this.trackPress}
                        onPressEnd={this.endPress}
                    />
                ))}
                {entries.length === 0 && (
                    <div className="workspace-empty">Folder is empty</div>
                )}
            </div>
        );
    }

    render() {
        const {folder, folderName, tip, loading, nameSort, dateSort, deepScan} =
            this.state;
        // top bar shows the picked root name + the relative dir on mobile
        const folderDisplay = mobile
            ? [folderName, folder].filter(Boolean).join("/") || null
            : folder;

        return (
            <>
                <FileTopbar
                    folderDisplay={folderDisplay}
                    loading={loading}
                    nameSort={nameSort}
                    dateSort={dateSort}
                    deepScan={deepScan}
                    onPickFolder={this.handlePickFolder}
                    onCycleNameSort={this.cycleNameSort}
                    onCycleDateSort={this.cycleDateSort}
                    onToggleDeepScan={this.handleToggleDeepScan}
                />
                <main className="workspace">{this.renderList()}</main>
                {tip && (
                    <div
                        ref={this.placeTip}
                        className="file-tooltip"
                        role="tooltip"
                        style={{
                            left: `${(tip.left + tip.right) / 2}px`,
                            top: `${tip.bottom + TOOLTIP_GAP}px`,
                        }}
                    >
                        {tip.name}
                    </div>
                )}
            </>
        );
    }
}
