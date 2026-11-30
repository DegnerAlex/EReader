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
  Panel,
  Section,
} from "react-bulma-components";
import { FaFolder } from "react-icons/fa6";
import { iconFor } from "./books";
import "./FileBrowser.scss";

export interface FileBrowserProps {
  folder: string | null;
  entries: { name: string; isDirectory?: boolean }[];
  loading: boolean;
  onPickFolder: () => void;
  onOpen: (name: string) => void;
}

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
            <Container>
              <Panel className="file-panel">
                {entries.map((entry) => (
                  <Panel.Block
                    key={entry.name}
                    className="file-row"
                    onClick={() => onOpen(entry.name)}
                  >
                    <Panel.Icon className="file-icon">
                      {iconFor(entry.name, entry.isDirectory)}
                    </Panel.Icon>
                    <span className="file-name">{entry.name}</span>
                  </Panel.Block>
                ))}
                {entries.length === 0 && (
                  <Panel.Block className="workspace-empty">
                    Folder is empty
                  </Panel.Block>
                )}
              </Panel>
            </Container>
          ) : (
            <Section>
              <Container>
                <Heading size={4} className="has-text-centered">
                  EReader
                </Heading>
                <p className="has-text-centered">
                  Select a book folder using the top bar.
                  <br />
                  Supported formats: EPUB, MOBI, AZW3, FB2, CBZ and PDF.
                </p>
              </Container>
            </Section>
          )}
        </main>
      </>
    );
  }
}

