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

export class FileBrowser extends Component<FileBrowserProps> {
  render() {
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
      onOpen,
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
                  <span className="file-name">..</span>
                  <span className="file-meta" />
                </div>
              )}
              {entries.map((entry) => (
                <div
                  key={entry.name}
                  className="file-row"
                  onClick={() => onOpen(entry.name)}
                >
                  <span className="file-icon">
                    {iconFor(entry.name, entry.isDirectory)}
                  </span>
                  <span className="file-name">{entry.name}</span>
                  <span className="file-meta">
                    {!entry.isDirectory &&
                      typeof entry.size === "number" &&
                      formatSize(entry.size)}
                    {entry.mtime instanceof Date &&
                      ` · ${formatDate(entry.mtime)}`}
                  </span>
                </div>
              ))}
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
      </>
    );
  }
}

