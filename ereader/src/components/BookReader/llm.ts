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

// Frontend side of the on-device LLM (Qwen3.5-0.8B): the selection actions
// (explain / translate / summarize) run through the Tauri backend, which
// streams tokens back over an IPC channel.

import {invoke, Channel} from "@tauri-apps/api/core";

export type LlmActionName = "explain" | "translate" | "summarize";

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

/** Starts a generation; events stream into `onEvent`. */
export async function runLlm(
    action: LlmActionName,
    text: string,
    onEvent: (event: LlmEvent) => void,
    targetLang?: string,
): Promise<void> {
    const channel = new Channel<LlmEvent>(onEvent);
    await invoke("llm_generate", {action, text, targetLang: targetLang ?? null, onToken: channel});
}

/** Asks the backend to stop the current generation at the next token. */
export async function cancelLlm(): Promise<void> {
    try {
        await invoke("llm_cancel");
    } catch {
        // nothing running anymore
    }
}
