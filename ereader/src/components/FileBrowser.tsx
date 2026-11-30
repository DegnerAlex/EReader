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
import { FaFolder } from "react-icons/fa6";
import { iconFor } from "./books";
import "./FileBrowser.scss";

export interface FileEntry {
  name: string;
  isDirectory?: boolean;
  size?: number;
  mtime?: Date;
}

export interface FileBrowserProps {
  folder: string | null;
  entries: FileEntry[];
  loading: boolean;
  onPickFolder: () => void;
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

const formatDate = (date: Date) =>
  `${date.toLocaleDateString(undefined, { day: "2-digit", month: "short" })} ` +
  date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export class FileBrowser extends Component<FileBrowserProps> {
  render() {
    const { folder, entries, loading, onPickFolder, onOpen } = this.props;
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

