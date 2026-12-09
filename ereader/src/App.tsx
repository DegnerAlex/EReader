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
    // Android open-with: an intent file arrives either cold (the activity
    // intent, consumed via take_open_uri) or warm (MainActivity forwards
    // the uri through window.__androidOpenUriHandler)
    if (isMobile()) {
      void this.takeAndroidOpenUri();
      (window as any).__androidOpenUriHandler = (uri: string) => {
        void this.openAndroidUri(uri);
      };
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

  // ── Android open-with interface ─────────────────────────────────────────

  // the uri of the session currently shown, so re-delivered intents for the
  // same file do not restart the reader; session === null clears it
  private lastIntentUri: string | null = null;

  // consumed once on boot: the uri the activity was started with
  private takeAndroidOpenUri = async () => {
    try {
      const uri = await invoke<string | null>("take_open_uri");
      if (uri) await this.openAndroidUri(uri);
    } catch (e) {
      // tolerate older builds or stubbed backends without the command
      console.error("take_open_uri failed", e);
    }
  };

  private openAndroidUri = async (uri: string) => {
    if (uri === this.lastIntentUri) return;
    this.reportError("");
    try {
      const file = await invoke<{name: string; data: number[]}>("read_intent_file", {
        uri,
      });
      if (!isEbook(file.name)) {
        this.reportError(`"${file.name}" is not a supported e-book format`);
        return;
      }
      const data = new Uint8Array(file.data);
      this.lastIntentUri = uri;
      // the uri doubles as the position key: the reader saves and restores
      // the position for intent-opened books just like for library books
      this.setState({ session: { name: file.name, data, positionKey: `intent:${uri}` } });
    } catch (e) {
      this.reportError("openIntent: " + String((e as Error)?.stack ?? e));
    }
  };

  private closeBook = () => {
    // BookReader saves the position and tears the reading session down in
    // its unmount; the model dialog belongs to the reader session
    this.pickerRef.current?.hide();
    this.lastIntentUri = null;
    this.setState({ session: null });
  };

  private openModelPicker = () => {
    this.pickerRef.current?.show();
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
