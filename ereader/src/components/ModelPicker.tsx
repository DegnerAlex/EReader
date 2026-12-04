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
// yet) and from the reader toolbar. Selecting a model persists it as the
// default; a model that is not on disk is downloaded in the background and
// the row shows the download progress.

import {Component} from "preact/compat";
import {Progress} from "react-bulma-components";
import {FaCheck, FaDownload, FaMicrochip} from "react-icons/fa6";
import type {LlmModelInfo, LlmStatus} from "./BookReader/llm";
import {llmStatus, prepareLlm} from "./BookReader/llm";
import "./ModelPicker.scss";

interface ModelPickerProps {
    open: boolean;
    selected: string;
    onSelect: (id: string) => void;
    onClose: () => void;
}

interface ModelPickerState {
    status: LlmStatus | null;
    error: string | null;
    // download requested from this panel; tracked so progress is visible
    waiting: string | null;
    starting: string | null;
}

function formatSize(bytes: number): string {
    const gb = bytes / 1_000_000_000;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1_000_000)} MB`;
}

export class ModelPicker extends Component<ModelPickerProps, ModelPickerState> {
    state: ModelPickerState = {status: null, error: null, waiting: null, starting: null};

    private timer: ReturnType<typeof setInterval> | undefined;
    private refreshing = false;

    componentDidMount() {
        if (this.props.open) this.start();
    }

    componentDidUpdate(prev: ModelPickerProps) {
        if (prev.open !== this.props.open) {
            if (this.props.open) this.start();
            else this.stop();
        }
    }

    componentWillUnmount() {
        this.stop();
    }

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
        if (this.refreshing || !this.props.open) return;
        this.refreshing = true;
        try {
            const status = await llmStatus();
            if (!this.props.open) return;
            // the download started from this panel finished: dismiss it
            if (this.state.waiting && status.models.some(
                (item) => item.id === this.state.waiting && item.downloaded,
            )) {
                this.setState({waiting: null});
                this.props.onClose();
                return;
            }
            this.setState({status, error: status.error});
        } catch (e) {
            if (this.props.open) {
                this.setState({error: String((e as Error)?.message ?? e)});
            }
        } finally {
            this.refreshing = false;
        }
    };

    private choose = (model: LlmModelInfo) => {
        this.props.onSelect(model.id);
        if (model.downloaded) {
            this.dismiss();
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

    private dismiss = () => {
        this.stop();
        this.setState({waiting: null});
        this.props.onClose();
    };

    render() {
        const {open, selected} = this.props;
        const {status, error, starting} = this.state;
        if (!open) return null;
        const models = status?.models ?? [];
        return (
            <div className="model-picker-overlay" role="presentation" onClick={this.dismiss}>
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
                        {models.map((model) => {
                            const active = model.id === selected;
                            const downloading =
                                status?.downloading && status.downloadModel === model.id;
                            const progress = downloading ? status?.downloadProgress ?? 0 : 0;
                            return (
                                <button
                                    key={model.id}
                                    type="button"
                                    className={"model-row" + (active ? " active" : "")}
                                    onClick={() => this.choose(model)}
                                >
                                    <span className="model-radio" aria-hidden="true">
                                        {active ? <FaCheck/> : null}
                                    </span>
                                    <span className="model-body">
                                        <span className="model-name-line">
                                            <span className="model-name">{model.name}</span>
                                            <span className="model-size">{formatSize(model.sizeBytes)}</span>
                                        </span>
                                        <span className="model-description">{model.description}</span>
                                        {downloading && (
                                            <span className="model-progress">
                                                <Progress
                                                    color="primary"
                                                    max={1}
                                                    value={progress}
                                                />
                                                <span className="model-progress-text">
                                                    Downloading {Math.round(progress * 100)}%
                                                </span>
                                            </span>
                                        )}
                                    </span>
                                    {!model.downloaded && (
                                        <span className="model-action">
                                            {downloading || starting === model.id ? (
                                                <span>{Math.round(progress * 100)}%</span>
                                            ) : (
                                                <span>
                                                    <FaDownload/> Get
                                                </span>
                                            )}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {error && <div className="model-picker-error">{error}</div>}
                </div>
            </div>
        );
    }
}
