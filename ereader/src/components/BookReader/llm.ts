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

// Frontend side of the on-device LLM (Gemma 3 1B / Gemma 2 2B): the
// selection actions (explain / translate / summarize) run through the Tauri
// backend, which streams tokens back over an IPC channel. Models are not
// bundled; the picker downloads the selected one on demand.

import {invoke, Channel} from "@tauri-apps/api/core";

export type LlmActionName = "explain" | "translate" | "summarize";

/** Model offered by the backend (`llm_status.models`). */
export interface LlmModelInfo {
    id: string;
    name: string;
    description: string;
    sizeBytes: number;
    downloaded: boolean;
    /** false when the device does not have enough RAM to load the model;
     *  older backends omit the field, absence counts as supported */
    supported?: boolean;
}

/** Snapshot of the engine, polled by the model picker during a download. */
export interface LlmStatus {
    ready: boolean;
    readyModel: string | null;
    loading: boolean;
    busy: boolean;
    downloading: boolean;
    downloadModel: string | null;
    downloadProgress: number | null;
    gpu: boolean;
    error: string | null;
    models: LlmModelInfo[];
}

export const DEFAULT_LLM_MODEL = "gemma3-1b";

/** Short toolbar label for a model id. */
const MODEL_LABELS: Record<string, string> = {
    "gemma3-270m": "Gemma 3 270M",
    "gemma3-1b": "Gemma 3 1B",
    "gemma2-2b": "Gemma 2 2B",
};

export function modelLabel(id: string, models?: LlmModelInfo[]): string {
    const found = models?.find((m) => m.id === id);
    if (found) return found.name.replace(/\s+IT$/, "");
    // an unknown id prints as itself rather than impersonating another model
    return MODEL_LABELS[id] ?? id;
}

// mirrors the serde-tagged LlmEvent enum in src-tauri/src/llm.rs
export type LlmEvent =
    | {type: "status"; phase: string; progress?: number | null}
    | {type: "token"; text: string}
    | {type: "done"; text: string}
    | {type: "error"; message: string};

// a finished text selection in main-document viewport coordinates
export interface SelectionInfo {
    text: string;
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

export interface AiResult {
    action: LlmActionName;
    text: string;
    loading: boolean;
    error: string | null;
}

export function aiTitle(action: LlmActionName): string {
    if (action === "explain") return "Explanation";
    if (action === "translate") return "Translation";
    return "Summary";
}

/** Engine state plus the available models and download progress. */
export async function llmStatus(): Promise<LlmStatus> {
    return invoke<LlmStatus>("llm_status");
}

/** Starts downloading a model in the background; poll `llmStatus` for progress. */
export async function prepareLlm(model: string): Promise<void> {
    await invoke("llm_prepare", {model});
}

/** The user's GPU preference for on-device inference. */
export type GpuMode = "auto" | "cpu" | "gpu";

/** Starts a generation; events stream into `onEvent`. */
export async function runLlm(
    action: LlmActionName,
    text: string,
    onEvent: (event: LlmEvent) => void,
    targetLang?: string,
    model?: string,
    gpuMode?: GpuMode,
): Promise<void> {
    const channel = new Channel<LlmEvent>(onEvent);
    await invoke("llm_generate", {
        action,
        text,
        targetLang: targetLang ?? null,
        model: model ?? null,
        gpuMode: gpuMode ?? "auto",
        onToken: channel,
    });
}

/** Asks the backend to stop the current generation at the next token. */
export async function cancelLlm(): Promise<void> {
    try {
        await invoke("llm_cancel");
    } catch {
        // nothing running anymore
    }
}
