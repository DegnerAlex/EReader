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
    // download requested from this panel; tracked so progress is visible
    waiting: string | null;
    starting: string | null;
}

export class ModelPicker extends Component<ModelPickerProps, ModelPickerState> {
    state: ModelPickerState = {
        open: false,
        status: null,
        error: null,
        waiting: null,
        starting: null,
    };

    private timer: ReturnType<typeof setInterval> | undefined;
    private refreshing = false;

    componentDidMount() {
        void this.init();
    }

    componentWillUnmount() {
        this.stop();
    }

    // ── imperative handle for the app shell ─────────────────────────────

    // the reader toolbar model button opens the dialog
    open() {
        this.setState({open: true});
        this.start();
    }

    // closing a book tears the reader session down; the dialog belongs to it
    close = () => {
        this.stop();
        this.setState({waiting: null, open: false});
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
            this.setState({status, error: status.error});
            // a stale/unknown id from an older build falls back to a real model
            if (status.models.length && !status.models.some((item) => item.id === model)) {
                model = status.models[0].id;
                this.props.onModelChange(model);
                void saveLlmModel(model);
            }
            const selectedDownloaded = status.models.some(
                (item) => item.id === model && item.downloaded,
            );
            if (!selectedDownloaded) this.open();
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
            if (this.state.waiting && status.models.some(
                (item) => item.id === this.state.waiting && item.downloaded,
            )) {
                this.setState({waiting: null});
                this.close();
                return;
            }
            this.setState({status, error: status.error});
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
            this.close();
            return;
        }
        // already downloading: just make sure the progress row is visible
        if (this.state.status?.downloading && this.state.status.downloadModel === model.id) return;
        void this.download(model.id);
    };

    private download = async (id: string) => {
        this.setState({waiting: id, starting: id, error: null});
        try {
            await prepareLlm(id);
            await this.refresh();
        } catch (e) {
            this.setState({error: String((e as Error)?.message ?? e)});
        } finally {
            this.setState({starting: null});
        }
    };

    render() {
        const {selected} = this.props;
        const {open, status, error, starting} = this.state;
        if (!open) return null;
        const models = status?.models ?? [];
        return (
            <div className="model-picker-overlay" role="presentation" onClick={this.close}>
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
                                starting={starting}
                                status={status}
                                onChoose={this.choose}
                            />
                        ))}
                    </div>

                    {error && <div className="model-picker-error">{error}</div>}
                </div>
            </div>
        );
    }
}
