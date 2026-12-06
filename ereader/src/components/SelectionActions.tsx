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
// owned by BookReader; the engines only report selections.

import type {JSX} from "preact/compat";
import {Component} from "preact/compat";
import {writeText} from "@tauri-apps/plugin-clipboard-manager";
import {openUrl} from "@tauri-apps/plugin-opener";
import {
    FaAlignLeft,
    FaChevronDown,
    FaEarthEurope,
    FaGlobe,
    FaRegCopy,
    FaWandMagicSparkles,
    FaXmark,
} from "react-icons/fa6";
import type {AiResult, LlmActionName, SelectionInfo} from "./BookReader/llm";
import {aiTitle} from "./BookReader/llm";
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
    // translate panel: language chips expanded?
    langOpen: boolean;
    // result panel position while the user drags it by the header
    // (null = default anchored bottom-right). `y` is the distance from the
    // bottom of the window, so the bottom edge stays put while the panel
    // grows or shrinks with a new answer.
    pos: {x: number; y: number} | null;
    dragging: boolean;
}

// languages offered in the translate popup (keep the list short for the
// 1-2B models)
// Target languages for the AI selection actions. The models do not publish
// an official language list (Gemma 3 trains on 140+ languages, Gemma 2
// enumerates none), so this is the curated set both models translate
// reliably — the English-primary Gemma 2 2B is the limiter; everything here
// is a high-resource language for both training sets.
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

const ACTIONS: Array<{action: LlmActionName; label: string; icon: JSX.Element}> = [
    {action: "explain", label: "Explain", icon: <FaWandMagicSparkles/>},
    {action: "translate", label: "Translate", icon: <FaEarthEurope/>},
    {action: "summarize", label: "Summarize", icon: <FaAlignLeft/>},
];

export class SelectionActions extends Component<SelectionActionsProps, SelectionActionsState> {
    state: SelectionActionsState = {adjust: {dx: 0, dy: 0}, langOpen: false, pos: null, dragging: false};

    private menuRef: HTMLDivElement | null = null;
    private headRef: HTMLDivElement | null = null;
    private dragState: {dx: number; dy: number} | null = null;
    private panelSize: {w: number; h: number} = {w: 0, h: 0};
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
        // collapse the language chips when the panel switches action/goes away
        const prevAction = prev.result?.action ?? null;
        const nextAction = this.props.result?.action ?? null;
        if (this.state.langOpen && (prevAction !== nextAction || !this.props.result)) {
            this.setState({langOpen: false});
        }
        // a fresh panel (opened or switched action) drops back to its anchor
        if ((!prev.result && this.props.result) || (prevAction !== nextAction && this.props.result)) {
            if (this.state.pos) this.setState({pos: null});
        }
        this.syncDragListeners();
    }

    // ── result panel dragging (touch works too; the panel is pinned to the
    // window bounds while dragged) ────────────────────────────────────────

    private syncDragListeners() {
        const head = this.headRef;
        if (!head || !this.props.result) return;
        if (!head.onpointerdown) {
            head.addEventListener("pointerdown", this.onDragStart);
            head.addEventListener("pointermove", this.onDragMove);
            head.addEventListener("pointerup", this.onDragEnd);
            head.addEventListener("pointercancel", this.onDragEnd);
        }
    }

    private onDragStart = (e: PointerEvent) => {
        if ((e.target as HTMLElement).closest("button")) return;
        const panel = this.headRef?.parentElement;
        if (!panel) return;
        const rect = panel.getBoundingClientRect();
        this.panelSize = {w: rect.width, h: rect.height};
        this.dragState = {dx: e.clientX - rect.left, dy: e.clientY - rect.top};
        this.headRef?.setPointerCapture(e.pointerId);
        this.setState({dragging: true});
    };

    // the panel is a full-width sheet inside these breakpoints
    private isSheetBreakpoint() {
        return window.matchMedia("(max-width: 500px)").matches
            || window.matchMedia("(max-height: 500px)").matches;
    }

    private onDragMove = (e: PointerEvent) => {
        if (!this.dragState) return;
        // mobile sheet: the panel always spans the full screen width, so
        // dragging only moves it vertically
        const x = this.isSheetBreakpoint()
            ? 8
            : Math.min(
                Math.max(e.clientX - this.dragState.dx, 8),
                window.innerWidth - this.panelSize.w - 8,
            );
        const top = Math.min(
            Math.max(e.clientY - this.dragState.dy, 8),
            window.innerHeight - this.panelSize.h - 8,
        );
        // store the bottom edge: a following (longer/shorter) answer must
        // expand upward instead of pushing the panel off the screen
        const bottom = window.innerHeight - top - this.panelSize.h;
        this.setState({pos: {x, y: bottom}});
    };

    private onDragEnd = () => {
        if (!this.dragState) return;
        this.dragState = null;
        this.setState({dragging: false});
    };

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

    // panel style: dragged position (or the CSS anchor) plus the body
    // typography synced to the book text. Inside the sheet breakpoints the
    // horizontal anchor stays in the stylesheet (equal side insets), so only
    // the vertical position is set inline.
    private panelStyle(): JSX.CSSProperties | undefined {
        const style: Record<string, string> = {
            "--ai-body-size": `${16 * this.props.textScale}px`,
            "--ai-body-line": String(this.props.lineHeight),
        };
        if (this.state.pos) {
            if (this.isSheetBreakpoint()) {
                style.bottom = `${this.state.pos.y}px`;
                style.top = "auto";
            } else {
                style.left = `${this.state.pos.x}px`;
                style.bottom = `${this.state.pos.y}px`;
                style.right = "auto";
                style.top = "auto";
            }
            // never let the top edge leave the window when the answer grows
            style.maxHeight = `${Math.max(120, window.innerHeight - this.state.pos.y - 8)}px`;
        }
        return style as JSX.CSSProperties;
    }

    private handleCopy = (text: string) => {
        void (async () => {
            try {
                await writeText(text);
            } catch (e) {
                console.error("copy failed:", e);
            } finally {
                this.props.onDismiss();
            }
        })();
    };

    private handleSearch = (text: string) => {
        void openUrl(
            "https://duckduckgo.com/?q=" + encodeURIComponent(text.trim()),
        )
            .catch((e) => console.error("search failed:", e))
            .finally(() => this.props.onDismiss());
    };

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
        const {selection, result, onAction, onCloseResult} = this.props;
        return (
            <>
                {selection && !result && (
                    <div
                        className="ai-menu"
                        ref={(el) => {
                            this.menuRef = el;
                        }}
                        style={this.menuStyle(selection)}
                        role="menu"
                    >
                        {ACTIONS.map((item) => (
                            <button
                                key={item.action}
                                type="button"
                                className="ai-menu-btn"
                                onClick={() => onAction(item.action)}
                            >
                                {item.icon}
                                <span>{item.label}</span>
                            </button>
                        ))}
                        <span className="ai-menu-divider" role="separator"/>
                        <button
                            type="button"
                            className="ai-menu-btn ai-copy-btn"
                            title="Copy selection"
                            onClick={() => this.handleCopy(selection.text)}
                        >
                            <FaRegCopy/>
                            <span>Copy</span>
                        </button>
                        <button
                            type="button"
                            className="ai-menu-btn ai-search-btn"
                            title="Search the web"
                            onClick={() => this.handleSearch(selection.text)}
                        >
                            <FaGlobe/>
                            <span>Search</span>
                        </button>
                    </div>
                )}
                {result && (
                    <div
                        className={"ai-result"
                            + (result.loading ? " loading" : "")
                            + (this.state.dragging ? " dragging" : "")}
                        style={this.panelStyle()}
                    >
                        <div
                            className="ai-result-head"
                            ref={(el) => {
                                this.headRef = el;
                            }}
                        >
                            <span className="ai-result-title">
                                {aiTitle(result.action)}
                            </span>
                            <button
                                type="button"
                                className="ai-lang-btn"
                                title="Answer in"
                                onClick={() => this.setState({langOpen: !this.state.langOpen})}
                            >
                                {this.props.translateLang}
                                <FaChevronDown className={"ai-lang-caret" + (this.state.langOpen ? " open" : "")}/>
                            </button>
                            <button
                                type="button"
                                className="ai-result-close"
                                title={result.loading ? "Cancel generation" : "Close"}
                                onClick={onCloseResult}
                            >
                                <FaXmark/>
                            </button>
                        </div>
                        {this.state.langOpen && (
                            <div className="ai-lang-picker">
                                {TRANSLATE_LANGUAGES.map((lang) => (
                                    <button
                                        key={lang}
                                        type="button"
                                        className={"ai-lang-option" + (lang === this.props.translateLang ? " current" : "")}
                                        onClick={() => {
                                            this.setState({langOpen: false});
                                            if (lang !== this.props.translateLang) {
                                                this.props.onTranslateLang(lang);
                                            }
                                        }}
                                    >
                                        {lang}
                                    </button>
                                ))}
                            </div>
                        )}
                        <div className="ai-result-body">
                            {result.error
                                ? <span className="ai-result-error">{result.error}</span>
                                : result.text || <span className="ai-result-wait">{result.loading ? "Generating…" : ""}</span>}
                        </div>
                    </div>
                )}
            </>
        );
    }
}
