/*
 * Copyright 2026 Alex Degner (alex@ergofox.me)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// On-device LLM model picker. Opened on the first start (no GGUF downloaded
// yet) and from the reader toolbar. The dialog owns the model choice end to
// end: it restores the saved model, validates it against the backend status,
// persists the selection and downloads a missing GGUF while the row shows
// the progress. The app shell only mirrors the effective model id (through
// onModelChange) and can open/close the dialog through the ref handle.

import {Component} from "preact/compat";
import {getVersion} from "@tauri-apps/api/app";
import {FaMicrochip} from "react-icons/fa6";
import type {LlmModelInfo, LlmStatus} from "./BookReader/llm";
import {DEFAULT_LLM_MODEL, llmStatus, prepareLlm} from "./BookReader/llm";
import {getLlmModel, saveLlmModel} from "../settings";
import {ModelRow} from "./ModelPicker/ModelRow";
import "./ModelPicker.scss";

interface ModelPickerProps {
    /** the app shell's mirror of the effective model id (highlights the row) */
    selected: string;
    /** fired for every effective model change: restore, fallback, user pick */
    onModelChange: (id: string) => void;
}

interface ModelPickerState {
    open: boolean;
    status: LlmStatus | null;
    error: string | null;
    // the model this panel is acquiring: from the click until the status
    // reports it downloaded (prepareLlm already returns while the backend
    // downloads in the background, so one field covers both phases)
    pending: string | null;
    // the app version, shown in the footer: every device can verify it runs
    // the build it thinks it does (several debugging APKs shared one
    // version number, and stale installs produced phantom bugs)
    appVersion: string | null;
}

export class ModelPicker extends Component<ModelPickerProps, ModelPickerState> {
    state: ModelPickerState = {
        open: false,
        status: null,
        error: null,
        pending: null,
        appVersion: null,
    };

    private timer: ReturnType<typeof setInterval> | undefined;
    private refreshing = false;

    componentDidMount() {
        getVersion()
            .then((version) => this.setState({appVersion: version}))
            .catch(() => {
                // not fatal: the footer line only aids on-device debugging
            });
        void this.init();
    }

    componentWillUnmount() {
        this.stop();
    }

    // ── imperative handle for the app shell ─────────────────────────────

    // the reader toolbar model button opens the dialog
    show() {
        this.setState({open: true});
        this.start();
    }

    // closing a book tears the reader session down; the dialog belongs to it
    hide = () => {
        this.stop();
        this.setState({pending: null, open: false});
    };

    // restore the chosen model; if it is not on disk yet, open the picker so
    // the first start asks which model to download and use
    private init = async () => {
        let model = DEFAULT_LLM_MODEL;
        try {
            const saved = await getLlmModel();
            if (saved) model = saved;
        } catch {
            // store unavailable: keep the default
        }
        this.props.onModelChange(model);
        try {
            const status = await llmStatus();
            // prime the rows so the dialog never shows an empty list on open
            this.applyStatus(status);
            // a stale/unknown id from an older build falls back to a real
            // model: prefer the default (1B) when it is supported, then any
            // supported one — the list itself is sorted by size ascending
            let known = status.models.find(
                (item) => item.id === model && item.supported !== false,
            );
            if (!known && status.models.length) {
                const fallback =
                    status.models.find(
                        (item) =>
                            item.id === DEFAULT_LLM_MODEL && item.supported !== false,
                    ) ??
                    status.models.find((item) => item.supported !== false) ??
                    status.models[0];
                model = fallback.id;
                known = fallback;
                this.props.onModelChange(model);
                void saveLlmModel(model);
            }
            if (!known?.downloaded) this.show();
        } catch (e) {
            console.error("llm_status failed", e);
        }
    };

    private start() {
        this.stop();
        void this.refresh();
        this.timer = setInterval(() => void this.refresh(), 700);
    }

    private stop() {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    // every status snapshot lands here: it feeds the rows and the error line
    private applyStatus(status: LlmStatus) {
        this.setState({status, error: status.error});
    }

    private refresh = async () => {
        // no pre-await open check: start() fires refresh right after
        // setState({open: true}) and preact has not applied the state yet.
        // The in-flight result is dropped below if the dialog closed since.
        if (this.refreshing) return;
        this.refreshing = true;
        try {
            const status = await llmStatus();
            if (!this.state.open) return;
            // the download started from this panel finished: dismiss it
            if (this.state.pending && status.models.some(
                (item) => item.id === this.state.pending && item.downloaded,
            )) {
                this.setState({pending: null});
                this.hide();
                return;
            }
            this.applyStatus(status);
        } catch (e) {
            if (this.state.open) {
                this.setState({error: String((e as Error)?.message ?? e)});
            }
        } finally {
            this.refreshing = false;
        }
    };

    private choose = (model: LlmModelInfo) => {
        // the picker persists its own setting; the app only mirrors the id
        this.props.onModelChange(model.id);
        void saveLlmModel(model.id);
        if (model.downloaded) {
            this.hide();
            return;
        }
        void this.download(model.id);
    };

    private download = async (id: string) => {
        // already downloading: just make sure the progress row is visible
        if (this.state.status?.downloading && this.state.status.downloadModel === id) return;
        this.setState({pending: id, error: null});
        try {
            await prepareLlm(id);
            await this.refresh();
        } catch (e) {
            // the row falls back to its Get button
            this.setState({pending: null, error: String((e as Error)?.message ?? e)});
        }
    };

    render() {
        const {selected} = this.props;
        const {open, status, error, pending} = this.state;
        if (!open) return null;
        const models = status?.models ?? [];
        return (
            <div className="model-picker-overlay" role="presentation" onClick={this.hide}>
                <div
                    className="model-picker"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Choose the model"
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="model-picker-head">
                        <span className="model-picker-title">
                            <FaMicrochip/> Choose the model
                        </span>
                    </div>

                    <div className="model-list">
                        {!status && !error && (
                            <div className="model-placeholder">Checking installed models…</div>
                        )}
                        {models.map((model) => (
                            <ModelRow
                                key={model.id}
                                model={model}
                                selected={selected}
                                pending={pending}
                                status={status}
                                onChoose={this.choose}
                            />
                        ))}
                    </div>

                    {error && <div className="model-picker-error">{error}</div>}
                    {this.state.appVersion && (
                        <div className="model-picker-version">
                            EReader {this.state.appVersion}
                        </div>
                    )}
                </div>
            </div>
        );
    }
}
