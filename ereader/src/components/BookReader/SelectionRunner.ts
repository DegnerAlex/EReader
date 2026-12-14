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

// Runs the AI actions (explain / translate / summarize) on a text
// selection. Pure logic, no rendering: it owns the request sequence
// numbering, the "panel-open selection reruns the action" rule and the
// streamed-text accumulation, and applies its results through the deps
// callbacks. BookReader wires the deps to its own state.

import type {AiResult, LlmActionName, SelectionInfo} from "./llm";
import {cancelLlm, runLlm} from "./llm";

// Gemma sometimes appends a "**Translation:**" block (a self-translation of
// the answer into the book language) after explain/summarize answers. The
// prompt forbids it, but the model does not always listen — this guard cuts
// the answer at the marker line. The marker must be a bold heading or a
// "Translation:" label, so a sentence that merely mentions the word is safe.
// Applies to explain/summarize only: for the translate action such a line
// could be part of the requested output.
const TRANSLATION_MARKER =
    /(?:^|\n)[ \t]*(?:\*{2}[ \t]*(?:Translation|Перевод)\b[^*\n]*\*{2}|(?:Translation|Перевод)[ \t]*:)[^\n]*/i;

/** Truncates `text` before a self-translation marker line, if one is present. */
function cutTranslationMarker(text: string): string {
    const match = text.match(TRANSLATION_MARKER);
    return match ? text.slice(0, match.index).replace(/\n+$/, "") : text;
}

// the session values are read at call time: this.state can lag behind a
// running stream, so they must not be snapshotted at construction
export interface SelectionRunnerDeps {
    /** target language of the run; reread per request (the panel can
     *  switch it while the runner is alive) */
    translateLang(): string;
    /** the model the generation runs with — the app's mirror of the picker */
    llmModel(): string;
    /** the user's GPU preference ("auto" | "cpu" | "gpu") */
    gpuMode(): "auto" | "cpu" | "gpu";
    /** the selection an action acts on when the caller passes none */
    currentSelection(): SelectionInfo | null;
    /** the open result panel; drives the panel-open rerun rule */
    currentResult(): AiResult | null;
    /** replace the result panel content (null closes it) */
    patchResult(result: AiResult | null): void;
    /** show the selection popup / dismiss it */
    setSelection(selection: SelectionInfo | null): void;
    /** true once the reader is unmounting: in-flight events are dropped */
    disposed(): boolean;
}

export class SelectionRunner {
    private seq = 0;
    // the text the open result panel is working on: language changes and
    // panel-open re-runs act on this, not on the current DOM selection
    lastSelection: SelectionInfo | null = null;

    constructor(private readonly deps: SelectionRunnerDeps) {}

    // while a result panel is open, a new selection immediately reruns the
    // same action on the new text (e.g. translating paragraphs one after
    // another without touching the menu again, or Android's drag handles
    // editing the selection under the open panel)
    handleSelection = (info: SelectionInfo | null) => {
        const aiResult = this.deps.currentResult();
        if (info && aiResult && info.text.trim()) {
            // selectionchange also fires for our own programmatic sentence
            // selects and for identical re-reports — only a text change
            // may restart the generation
            if (info.text === this.lastSelection?.text) {
                this.deps.setSelection(info);
                return;
            }
            this.run(aiResult.action, info);
            return;
        }
        this.deps.setSelection(info);
    };

    close = () => {
        if (this.deps.currentResult()?.loading) void cancelLlm();
        this.deps.patchResult(null);
    };

    run = (action: LlmActionName, from?: SelectionInfo, lang?: string) => {
        const sel = from ?? this.deps.currentSelection();
        if (!sel) return;
        const seq = ++this.seq;
        this.lastSelection = sel;
        // no explicit cancel here: llm_generate already supersedes a running
        // request (the backend bumps its generation counter). An extra
        // cancel could arrive after the new request started and kill it.
        const targetLang = lang ?? this.deps.translateLang();
        // one place builds the result shape; the stream handlers below only
        // describe what changed
        const update = (patch: Partial<AiResult>) =>
            this.deps.patchResult({action, ...patch} as AiResult);
        this.deps.setSelection(null);
        update({text: "", loading: true, error: null});
        void (async () => {
            // accumulate locally: this.state can lag behind the stream.
            // The backend trims the final text (llm.rs `out.trim()`), so
            // live whitespace handling must match it or the panel height
            // visibly jumps the moment generation finishes
            let acc = "";
            let pendingWs = "";
            const applyPiece = (piece: string) => {
                // drop the model's leading whitespace before the first
                // visible character (it would render as blank lines and
                // then collapse away at done)
                if (!acc && !pendingWs) {
                    piece = piece.replace(/^\s+/, "");
                    if (!piece) return;
                }
                // hold back a trailing whitespace run: it only becomes real
                // text if a non-whitespace token follows, otherwise the
                // final trim would remove it
                const visible = piece.replace(/\s+$/, "");
                const ws = piece.slice(visible.length);
                acc += pendingWs + visible;
                pendingWs = ws;
            };
            // set when the marker guard cuts the answer: the follow-up
            // "cancelled" error must finalize the truncated panel instead of
            // closing it
            let cutOff = false;
            try {
                await runLlm(
                    action,
                    sel.text,
                    (event) => {
                        if (this.deps.disposed() || seq !== this.seq) return;
                    if (event.type === "token") {
                        if (!cutOff) {
                            applyPiece(event.text);
                            if (action !== "translate") {
                                const cut = cutTranslationMarker(acc);
                                if (cut !== acc) {
                                    // the self-translation block started:
                                    // freeze the answer before it and stop
                                    // generating
                                    acc = cut;
                                    pendingWs = "";
                                    cutOff = true;
                                    void cancelLlm();
                                }
                            }
                            update({text: acc, loading: true, error: null});
                        }
                    } else if (event.type === "done") {
                        // the backend already trims: identical to what the
                        // stream showed, so the panel never reflows here.
                        // The marker cut is applied again in case the block
                        // arrived in the last token batch.
                        const text = cutTranslationMarker(acc || event.text);
                        update({text, loading: false, error: null});
                    } else if (event.type === "error") {
                        if (/cancelled/i.test(event.message)) {
                            if (cutOff) {
                                // our own marker guard did the cancelling:
                                // keep the truncated answer on the panel
                                update({text: acc, loading: false, error: null});
                                return;
                            }
                            this.deps.patchResult(null);
                        } else {
                            update({text: "", loading: false, error: event.message});
                        }
                    } else if (event.type === "status") {
                        // first start: the model downloads right in the panel
                        if (event.phase === "download") {
                            const pct = event.progress != null
                                ? ` ${Math.round(event.progress * 100)}%`
                                : "";
                            update({text: `Downloading model…${pct}`, loading: true, error: null});
                        } else {
                            update({text: "", loading: true, error: null});
                        }
                    }
                }, targetLang, this.deps.llmModel(), this.deps.gpuMode());
            } catch (e) {
                if (this.deps.disposed() || seq !== this.seq) return;
                update({text: "", loading: false, error: String((e as Error)?.message ?? e)});
            }
        })();
    };
}
