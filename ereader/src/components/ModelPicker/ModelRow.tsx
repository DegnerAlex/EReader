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

// One row of the model picker list: name, size, description and the
// download progress while the model is being fetched. A stateless child of
// the dialog; the markup and its class hooks live in the parent's
// ModelPicker.scss.

import {Component} from "preact/compat";
import {Progress} from "react-bulma-components";
import {FaCheck, FaDownload} from "react-icons/fa6";
import type {LlmModelInfo, LlmStatus} from "../BookReader/llm";

interface ModelRowProps {
    model: LlmModelInfo;
    selected: string;
    // id of a model this panel is acquiring (request in flight or download
    // running); while set, the row shows the progress instead of "Get"
    pending: string | null;
    status: LlmStatus | null;
    onChoose: (model: LlmModelInfo) => void;
}

// model sizes are shown in decimal GB/MB (marketing units, like the
// download pages) — NOT the binary-ladder formatSize used for library files
function formatSize(bytes: number): string {
    const gb = bytes / 1_000_000_000;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1_000_000)} MB`;
}

export class ModelRow extends Component<ModelRowProps> {
    render() {
        const {model, selected, pending, status, onChoose} = this.props;
        const active = model.id === selected;
        const supported = model.supported !== false;
        const downloading =
            status?.downloading && status.downloadModel === model.id;
        const progress = downloading ? status?.downloadProgress ?? 0 : 0;
        const pct = Math.round(progress * 100);
        return (
            <button
                type="button"
                className={
                    "model-row" + (active ? " active" : "") + (supported ? "" : " unsupported")
                }
                onClick={() => supported && onChoose(model)}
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
                                Downloading {pct}%
                            </span>
                        </span>
                    )}
                </span>
                {!supported ? (
                    <span className="model-action">Not enough RAM</span>
                ) : !model.downloaded && (
                    <span className="model-action">
                        {downloading || pending === model.id ? (
                            <span>{pct}%</span>
                        ) : (
                            <span>
                                <FaDownload/> Get
                            </span>
                        )}
                    </span>
                )}
            </button>
        );
    }
}
