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

import {Component, createRef} from "preact/compat";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {readFile} from "@tauri-apps/plugin-fs";
import {Notification} from "react-bulma-components";
import type {ReadingSession} from "./components/BookReader";
import {BookReader} from "./components/BookReader";
import {FileBrowser} from "./components/FileBrowser";
import {ModelPicker} from "./components/ModelPicker";
import {DEFAULT_LLM_MODEL} from "./components/BookReader/llm";
import {isEbook} from "./components/books";
import {isMobile} from "./storage";
import "./App.scss";

// ── app shell: switches between the two screens ────────────────────────────

interface AppState {
  // the open reading session, handed over by FileBrowser
  session: ReadingSession | null;
  error: string;
  // on-device LLM selected in the model picker (mirrored from the picker)
  llmModel: string;
}

class App extends Component<Record<string, never>, AppState> {
  state: AppState = {
    session: null,
    error: "",
    llmModel: DEFAULT_LLM_MODEL,
  };

  // the picker owns the model choice end to end (restore, validation,
  // download, persistence); the app only mirrors the effective id for the
  // reader engines
  private pickerRef = createRef<ModelPicker>();

  private dismissSplash = () => {
    const el = document.getElementById("splash");
    if (!el) return;
    el.classList.add("splash-hide");
    setTimeout(() => el.remove(), 400);
  };

  componentDidMount() {
    // the app shell is rendered: dismiss the static splash screen
    this.dismissSplash();
    // desktop CLI: `ereader /path/to/book.epub` opens straight into the
    // book; a second launch of the binary forwards its argument to this
    // instance through the single-instance plugin
    if (!isMobile()) {
      void this.openCliBookFromArgs();
      void listen<string>("cli-open-book", (event) =>
        void this.openCliBook(event.payload),
      );
    }
  }

  // ── CLI interface ─────────────────────────────────────────────────────────

  // the book requested by this process's own command line; the command is
  // polled on start, so there is no race with the window load
  private openCliBookFromArgs = async () => {
    try {
      const path = await invoke<string | null>("cli_book");
      if (path) await this.openCliBook(path);
    } catch (e) {
      // tolerate older builds or stubbed backends without the command
      console.error("cli_book failed", e);
    }
  };

  private openCliBook = async (path: string) => {
    const name = path.split("/").pop() ?? path;
    if (!isEbook(name)) return;
    this.reportError("");
    try {
      const data = await readFile(path);
      // the absolute path doubles as the position key, the same key a book
      // opened through the library gets, so both routes share the position
      this.setState({ session: { name, data, positionKey: path } });
    } catch (e) {
      this.reportError("cliBook: " + String((e as Error)?.stack ?? e));
    }
  };

  private closeBook = () => {
    // BookReader saves the position and tears the reading session down in
    // its unmount; the model dialog belongs to the reader session
    this.pickerRef.current?.close();
    this.setState({ session: null });
  };

  private openModelPicker = () => {
    this.pickerRef.current?.open();
  };

  private handleModelChange = (id: string) => {
    this.setState({ llmModel: id });
  };

  private reportError = (message: string) => {
    this.setState({ error: message });
  };

  private handleOpenBook = (session: ReadingSession) => {
    this.setState({ session });
  };

  render() {
    const { error, session, llmModel } = this.state;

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
            llmModel={llmModel}
            onOpenModelPicker={this.openModelPicker}
            onClose={this.closeBook}
            onError={this.reportError}
          />
        ) : (
          <FileBrowser
            onOpenBook={this.handleOpenBook}
            onError={this.reportError}
          />
        )}

        <ModelPicker
          ref={this.pickerRef}
          selected={llmModel}
          onModelChange={this.handleModelChange}
        />
      </div>
    );
  }
}

export default App;
