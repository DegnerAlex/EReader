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

// Floating selection menu (explain / translate / summarize) and the
// streaming result panel for the on-device LLM. Both are chrome overlays
// owned by BookReader; the engines only report selections. The menu lives
// in ./SelectionActions/SelectionMenu; the result panel — with its own
// drag behaviour, position state and language chips — in
// ./SelectionActions/ResultPanel. This shell keeps only what both share:
// the menu window-fit correction.

import type {JSX} from "preact/compat";
import {Component} from "preact/compat";
import type {AiResult, LlmActionName, SelectionInfo} from "./BookReader/llm";
import {SelectionMenu} from "./SelectionActions/SelectionMenu";
import {ResultPanel} from "./SelectionActions/ResultPanel";
import "./SelectionActions.scss";

// the popup floats above/below the selection with this margin
const MENU_MARGIN = 8;

interface SelectionActionsProps {
    selection: SelectionInfo | null;
    result: AiResult | null;
    translateLang: string;
    // the panel body matches the book text size
    textScale: number;
    lineHeight: number;
    onAction: (action: LlmActionName) => void;
    onCloseResult: () => void;
    onTranslateLang: (lang: string) => void;
    // plain (non-LLM) menu actions: dismiss the menu after copy/search
    onDismiss: () => void;
}

interface SelectionActionsState {
    // correction applied after measuring the rendered popup, so it always
    // stays inside the window
    adjust: {dx: number; dy: number};
}

// languages offered in the translate popup
//
// The models do not publish an official language list (Gemma 3 trains on
// 140+ languages, Gemma 2 enumerates none), so this is the curated set both
// models translate reliably — the English-primary Gemma 2 2B is the
// limiter; everything here is a high-resource language for both training
// sets.
export const TRANSLATE_LANGUAGES = [
    // Germanic
    "English",
    "German",
    "Dutch",
    "Swedish",
    "Norwegian",
    "Danish",
    // Romance
    "French",
    "Spanish",
    "Catalan",
    "Italian",
    "Portuguese",
    "Romanian",
    // Slavic
    "Czech",
    "Slovak",
    "Polish",
    "Ukrainian",
    "Russian",
    "Bulgarian",
    "Serbian",
    "Croatian",
    // other European
    "Greek",
    "Hungarian",
    "Finnish",
    "Turkish",
    // Middle East / South Asia
    "Arabic",
    "Hebrew",
    "Hindi",
    // Asia-Pacific
    "Indonesian",
    "Vietnamese",
    "Chinese",
    "Japanese",
    "Korean",
];

export class SelectionActions extends Component<SelectionActionsProps, SelectionActionsState> {
    state: SelectionActionsState = {adjust: {dx: 0, dy: 0}};

    private menuRef: HTMLDivElement | null = null;
    // pending re-measure frame; cancelled on unmount and when a newer
    // selection supersedes it
    private fitFrame = 0;

    componentDidMount() {
        this.fitMenu();
    }

    componentWillUnmount() {
        cancelAnimationFrame(this.fitFrame);
    }

    componentDidUpdate(prev: SelectionActionsProps) {
        if (prev.selection !== this.props.selection) {
            // new anchor: drop the old correction first, then re-measure
            if (this.state.adjust.dx !== 0 || this.state.adjust.dy !== 0) {
                this.setState({adjust: {dx: 0, dy: 0}});
            }
            // supersede a pending frame instead of stacking extra measures
            cancelAnimationFrame(this.fitFrame);
            this.fitFrame = requestAnimationFrame(() => this.fitMenu());
        }
    }

    // keep the popup inside the window no matter where the selection is
    // (including selections that end below the fold): measure the rendered
    // rect and shift it until it fits every edge
    private fitMenu() {
        const el = this.menuRef;
        if (!el || !this.props.selection) return;
        const rect = el.getBoundingClientRect();
        const m = 8;
        let dx = 0;
        let dy = 0;
        if (rect.left < m) dx = m - rect.left;
        else if (rect.right > window.innerWidth - m) dx = window.innerWidth - m - rect.right;
        if (rect.top < m) dy = m - rect.top;
        else if (rect.bottom > window.innerHeight - m) dy = window.innerHeight - m - rect.bottom;
        if (dx !== this.state.adjust.dx || dy !== this.state.adjust.dy) {
            this.setState({adjust: {dx, dy}});
        }
    }

    private menuStyle(selection: SelectionInfo): JSX.CSSProperties {
        const {adjust} = this.state;
        const shift = `translate(${adjust.dx}px, ${adjust.dy}px)`;
        const half = 75; // approx half the popup width, keeps it on screen
        const x = Math.min(
            Math.max(selection.left + selection.width / 2, half + MENU_MARGIN),
            window.innerWidth - half - MENU_MARGIN,
        );
        // the vertical popup is ~5 rows (~210px): prefer above the selection,
        // but only when it actually fits above; otherwise drop it below and
        // let fitMenu() clamp the result into the window
        const estHeight = 220;
        const base = selection.top > estHeight
            ? {top: `${Math.max(MENU_MARGIN, selection.top - MENU_MARGIN)}px`, transform: "translate(-50%, -100%)"}
            : {top: `${selection.bottom + MENU_MARGIN}px`, transform: "translate(-50%, 0)"};
        return {
            left: `${x}px`,
            ...base,
            transform: `${base.transform} ${shift}`,
        } as JSX.CSSProperties;
    }

    render() {
        const {selection, result} = this.props;
        return (
            <>
                {selection && !result && (
                    <SelectionMenu
                        selection={selection}
                        style={this.menuStyle(selection)}
                        onRef={(el) => {
                            this.menuRef = el;
                        }}
                        onAction={this.props.onAction}
                        onDismiss={this.props.onDismiss}
                    />
                )}
                {result && (
                    <ResultPanel
                        result={result}
                        translateLang={this.props.translateLang}
                        textScale={this.props.textScale}
                        lineHeight={this.props.lineHeight}
                        onCloseResult={this.props.onCloseResult}
                        onTranslateLang={this.props.onTranslateLang}
                    />
                )}
            </>
        );
    }
}
