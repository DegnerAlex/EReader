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
import {
  Button,
  Container,
  Heading,
  Navbar,
  Section,
} from "react-bulma-components";
import {
  FaArrowTurnUp,
  FaCaretDown,
  FaCaretUp,
  FaFolder,
  FaFolderTree,
} from "react-icons/fa6";
import { iconFor } from "./books";
import "./FileBrowser.scss";

export interface FileEntry {
  name: string;
  isDirectory?: boolean;
  size?: number;
  mtime?: Date;
  // mobile (scoped storage): relative path within the picked root folder
  path?: string;
}

export type SortDir = "off" | "asc" | "desc";

interface FileBrowserState {
  // long-press tooltip: the full name plus the viewport rect of its row
  tip: {
    name: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
  } | null;
}

export interface FileBrowserProps {
  folder: string | null;
  entries: FileEntry[];
  loading: boolean;
  nameSort: SortDir;
  dateSort: SortDir;
  deepScan: boolean;
  onPickFolder: () => void;
  onCycleNameSort: () => void;
  onCycleDateSort: () => void;
  onToggleDeepScan: () => void;
  canGoUp: boolean;
  onGoUp: () => void;
  onOpen: (name: string) => void;
}

const formatSize = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
};

// numeric date, no words: 2026.12.02 14:07
const formatDate = (date: Date) =>
  `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.` +
  `${String(date.getDate()).padStart(2, "0")} ` +
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

// second line of a row: size and modification time, whatever is known
const formatMeta = (entry: FileEntry) => {
  const parts: string[] = [];
  if (!entry.isDirectory && typeof entry.size === "number") {
    parts.push(formatSize(entry.size));
  }
  if (entry.mtime instanceof Date) parts.push(formatDate(entry.mtime));
  return parts.join(" · ");
};

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;
const TOOLTIP_MS = 2600;
const TOOLTIP_GAP = 6;
const TOOLTIP_EDGE = 8;

export class FileBrowser extends Component<FileBrowserProps, FileBrowserState> {
  state: FileBrowserState = { tip: null };

  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private tipTimer: ReturnType<typeof setTimeout> | null = null;
  private pressOrigin = { x: 0, y: 0 };
  // a long press is followed by a click on release; open nothing in that case
  private suppressOpen = false;

  componentDidMount() {
    // capture phase: the list scrolls itself, so a scroll does not bubble
    window.addEventListener("scroll", this.hideTip, true);
    window.addEventListener("resize", this.hideTip);
    document.addEventListener("pointerdown", this.onDocumentPress);
  }

  componentWillUnmount() {
    window.removeEventListener("scroll", this.hideTip, true);
    window.removeEventListener("resize", this.hideTip);
    document.removeEventListener("pointerdown", this.onDocumentPress);
    this.clearPress();
    this.clearTipTimer();
  }

  private onDocumentPress = () => {
    // any new press dismisses a visible tooltip; the press itself still works
    this.hideTip();
  };

  private clearPress = () => {
    if (this.pressTimer !== null) {
      clearTimeout(this.pressTimer);
      this.pressTimer = null;
    }
  };

  private clearTipTimer = () => {
    if (this.tipTimer !== null) {
      clearTimeout(this.tipTimer);
      this.tipTimer = null;
    }
  };

  private hideTip = () => {
    this.clearTipTimer();
    if (this.state.tip) this.setState({ tip: null });
  };

  private beginPress = (e: PointerEvent, name: string) => {
    // touch and pen only: with a mouse the native `title` tooltip covers it,
    // and a held mouse button would otherwise pop the bubble by accident
    if (e.pointerType === "mouse") return;
    this.clearPress();
    this.suppressOpen = false;
    this.pressOrigin = { x: e.clientX, y: e.clientY };
    const row = e.currentTarget as HTMLElement;
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      this.suppressOpen = true;
      const rect = row.getBoundingClientRect();
      this.clearTipTimer();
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
      this.clearPress();
    }
  };

  private endPress = () => {
    this.clearPress();
  };

  private openEntry = (name: string) => {
    if (this.suppressOpen) {
      // release after a long press: keep the tooltip, open nothing
      this.suppressOpen = false;
      return;
    }
    this.hideTip();
    this.props.onOpen(name);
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

  render() {
    const { tip } = this.state;
    const {
      folder,
      entries,
      loading,
      nameSort,
      dateSort,
      deepScan,
      onPickFolder,
      onCycleNameSort,
      onCycleDateSort,
      onToggleDeepScan,
      canGoUp,
      onGoUp,
    } = this.props;
    return (
      <>
        <Navbar className="topbar">
          <Navbar.Brand>
            <Navbar.Item renderAs="div">
              <Button
                size="small"
                className="folder-btn"
                title="Choose folder"
                onClick={onPickFolder}
              >
                <FaFolder />
              </Button>
            </Navbar.Item>
            <Navbar.Item
              renderAs="div"
              className="folder-path"
              title={folder ?? ""}
            >
              {folder ?? "No folder selected"}
            </Navbar.Item>
            <Navbar.Item renderAs="div" className="sort-slot">
              <Button
                size="small"
                className={"sort-btn" + (nameSort !== "off" ? " is-primary" : "")}
                title={
                  nameSort === "off"
                    ? "Sort by name"
                    : nameSort === "asc"
                      ? "Sorted by name, ascending"
                      : "Sorted by name, descending"
                }
                onClick={onCycleNameSort}
              >
                Name
                {nameSort === "asc" && <FaCaretUp />}
                {nameSort === "desc" && <FaCaretDown />}
              </Button>
              <Button
                size="small"
                className={"sort-btn" + (dateSort !== "off" ? " is-primary" : "")}
                title={
                  dateSort === "off"
                    ? "Sort by modification date"
                    : dateSort === "asc"
                      ? "Sorted by date, oldest first"
                      : "Sorted by date, newest first"
                }
                onClick={onCycleDateSort}
              >
                Modified
                {dateSort === "asc" && <FaCaretUp />}
                {dateSort === "desc" && <FaCaretDown />}
              </Button>
              <Button
                size="small"
                className={"sort-btn" + (deepScan ? " is-primary" : "")}
                title={
                  deepScan
                    ? "Recursive library view is on: showing every supported file in subfolders"
                    : "Scan all subfolders and show every supported file"
                }
                onClick={onToggleDeepScan}
              >
                <FaFolderTree />
              </Button>
            </Navbar.Item>
            {loading && (
              <Navbar.Item renderAs="div" className="loading-note">
                Loading…
              </Navbar.Item>
            )}
          </Navbar.Brand>
        </Navbar>

        <main className="workspace">
          {folder ? (
            <div className="file-list">
              {/* jump to the parent folder, hidden at the library root
                  and in the recursive library view */}
              {!deepScan && canGoUp && (
                <div
                  className="file-row parent-row"
                  title="Go up one level"
                  onClick={onGoUp}
                >
                  <span className="file-icon">
                    <FaArrowTurnUp />
                  </span>
                  <span className="file-text">
                    <span className="file-row-name">..</span>
                  </span>
                </div>
              )}
              {entries.map((entry) => {
                const meta = formatMeta(entry);
                return (
                  <div
                    key={entry.name}
                    className="file-row"
                    title={entry.name}
                    onClick={() => this.openEntry(entry.name)}
                    onPointerDown={(e) => this.beginPress(e, entry.name)}
                    onPointerMove={this.trackPress}
                    onPointerUp={this.endPress}
                    onPointerCancel={this.endPress}
                    onPointerLeave={this.endPress}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <span className="file-icon">
                      {iconFor(entry.name, entry.isDirectory)}
                    </span>
                    <span className="file-text">
                      <span className="file-row-name">{entry.name}</span>
                      {meta && <span className="file-row-meta">{meta}</span>}
                    </span>
                  </div>
                );
              })}
              {entries.length === 0 && (
                <div className="workspace-empty">Folder is empty</div>
              )}
            </div>
          ) : (
            <Section>
              <Container>
                <Heading size={4} className="has-text-centered">
                  EReader
                </Heading>
                <p className="has-text-centered">
                  Select a book folder using the top bar.
                  <br />
                  Supported formats: EPUB, MOBI, AZW3, FB2, CBZ.
                </p>
              </Container>
            </Section>
          )}
        </main>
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

