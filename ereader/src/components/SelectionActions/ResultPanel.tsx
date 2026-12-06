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

// The streaming result panel: header with the language picker and close,
// and the answer body. The panel owns its drag behaviour (touch works too;
// pinned to the window bounds while dragged) and its position state. The
// markup and its class hooks live in the parent's SelectionActions.scss.

import {Component} from "preact/compat";
import {FaChevronDown, FaXmark} from "react-icons/fa6";
import type {AiResult} from "../BookReader/llm";
import {aiTitle} from "../BookReader/llm";
import {TRANSLATE_LANGUAGES} from "../SelectionActions";

interface ResultPanelProps {
    result: AiResult;
    translateLang: string;
    // the panel body matches the book text size
    textScale: number;
    lineHeight: number;
    onCloseResult: () => void;
    onTranslateLang: (lang: string) => void;
}

interface ResultPanelState {
    // language chips expanded?
    langOpen: boolean;
    // panel position while dragged by the header (null = default anchored
    // bottom-right). `y` is the distance from the bottom of the window, so
    // the bottom edge stays put while the panel grows or shrinks with a
    // new answer.
    pos: {x: number; y: number} | null;
    dragging: boolean;
}

export class ResultPanel extends Component<ResultPanelProps, ResultPanelState> {
    state: ResultPanelState = {langOpen: false, pos: null, dragging: false};

    private headRef: HTMLDivElement | null = null;
    private dragState: {dx: number; dy: number} | null = null;
    private panelSize: {w: number; h: number} = {w: 0, h: 0};

    componentDidMount() {
        this.syncDragListeners();
    }

    componentDidUpdate(prev: ResultPanelProps) {
        // switching the action collapses the language chips and drops the
        // panel back to its anchor
        if (prev.result.action !== this.props.result.action) {
            this.setState({langOpen: false});
            if (this.state.pos) this.setState({pos: null});
        }
        this.syncDragListeners();
    }

    // the listeners live on the header element, which is re-created with
    // every mount; the guard keeps them from being added twice
    private syncDragListeners() {
        const head = this.headRef;
        if (!head) return;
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

    // panel style: dragged position (or the CSS anchor) plus the body
    // typography synced to the book text. Inside the sheet breakpoints the
    // horizontal anchor stays in the stylesheet (equal side insets), so only
    // the vertical position is set inline.
    private panelStyle() {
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
        return style;
    }

    render() {
        const {result, translateLang, onCloseResult, onTranslateLang} = this.props;
        const {langOpen, dragging} = this.state;
        return (
            <div
                className={"ai-result"
                    + (result.loading ? " loading" : "")
                    + (dragging ? " dragging" : "")}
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
                        onClick={() => this.setState({langOpen: !langOpen})}
                    >
                        {translateLang}
                        <FaChevronDown className={"ai-lang-caret" + (langOpen ? " open" : "")}/>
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
                {langOpen && (
                    <div className="ai-lang-picker">
                        {TRANSLATE_LANGUAGES.map((lang) => (
                            <button
                                key={lang}
                                type="button"
                                className={"ai-lang-option" + (lang === translateLang ? " current" : "")}
                                onClick={() => {
                                    this.setState({langOpen: false});
                                    if (lang !== translateLang) {
                                        onTranslateLang(lang);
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
        );
    }
}
