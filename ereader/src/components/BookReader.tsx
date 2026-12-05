// Copyright 2026 Alex Degner (alex@ergofox.me)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Screen 2 shell: parses the book, chooses an engine and renders the chrome
// (toolbar, table of contents, footer). The reading engines themselves live
// in ./BookReader/SeamlessReader and ./BookReader/PaginatedReader.

import {Component, createRef} from "preact/compat";
import {
    Button,
    Menu,
    Navbar,
    Progress,
} from "react-bulma-components";
import {
    FaChevronLeft,
    FaGear,
    FaListUl,
} from "react-icons/fa6";
import type {FlatTocItem, TocItem} from "./books";
import {flattenToc} from "./books";
import type {ReadingPosition} from "../settings";
import {ReaderControls} from "./ReaderControls";
import {SelectionActions} from "./SelectionActions";
import {SeamlessReader} from "./BookReader/SeamlessReader";
import {PaginatedReader} from "./BookReader/PaginatedReader";
import type {AiResult, LlmActionName, SelectionInfo} from "./BookReader/llm";
import {cancelLlm, runLlm} from "./BookReader/llm";
import "./BookReader.scss";

export type FlowMode = "scrolled" | "paginated";

// what an engine reports back after scrolling / turning a page
export interface LocationDetail {
    fraction?: number;
    cfi?: string;
    tocItem?: { label: string } | null;
    chapter?: string;
    sectionIndex?: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FoliateBook = any;

// the commands the shell (TOC, footer, keyboard) sends to the active engine
export interface ReaderEngineHandle {
    go(direction: -1 | 1): void;
    goTo(href: string): void;
}

interface BookReaderProps {
    session: { name: string; data: Uint8Array };
    savedPosition: ReadingPosition | null;
    toc: FlatTocItem[];
    tocOpen: boolean;
    controlsOpen: boolean;
    flowMode: FlowMode;
    textScale: number;
    lineHeight: number;
    readingBackground: string;
    progress: number;
    translateLang: string;
    llmModel: string;
    onOpenModelPicker: () => void;
    onTranslateLang: (lang: string) => void;
    onToggleToc: () => void;
    onToggleControls: () => void;
    onToggleFlow: () => void;
    onClose: () => void;
    onTextScale: (scale: number) => void;
    onLineHeight: (value: number) => void;
    onReadingBackground: (value: string) => void;
    onLoaded: (toc: FlatTocItem[]) => void;
    onRelocate: (detail: LocationDetail) => void;
    onError: (message: string) => void;
}

interface BookReaderState {
    book: FoliateBook;
    fixedLayout: boolean;
    // finished text selection the AI popup floats over
    selection: SelectionInfo | null;
    aiResult: AiResult | null;
}

export class BookReader extends Component<BookReaderProps, BookReaderState> {
    state: BookReaderState = {book: null, fixedLayout: false, selection: null, aiResult: null};

    private _disposed = false;
    private seamlessRef = createRef<SeamlessReader>();
    private paginatedRef = createRef<PaginatedReader>();
    // last known reading fraction, handed to the next engine on a mode switch
    private fraction = 0;

    componentDidMount() {
        document.addEventListener("keydown", this.onKey);
        this.parseBook();
    }

    componentWillUnmount() {
        this._disposed = true;
        document.removeEventListener("keydown", this.onKey);
        // stop a running generation: the backend would otherwise keep the
        // model busy (CPU/RAM) and block the next request
        if (this.state.aiResult?.loading) void cancelLlm();
    }

    private parseBook() {
        const session = this.props.session;
        void (async () => {
            try {
                const {makeBook} = await import("foliate-js/view.js");
                const parsed = await makeBook(
                    new File([session.data as BlobPart], session.name),
                );
                if (this._disposed) return;
                const isMobiLike = !!parsed.mobi;
                const fixedLayout =
                    parsed.rendition?.layout === "pre-paginated" && !isMobiLike;
                this.setState({book: parsed, fixedLayout});
                this.props.onLoaded(flattenToc((parsed.toc ?? []) as TocItem[]));
            } catch (e) {
                if (!this._disposed) this.fail("parseBook: " + String((e as Error)?.stack ?? e));
            }
        })();
    }

    private get paginated() {
        return this.state.fixedLayout || this.props.flowMode === "paginated";
    }

    // commands (TOC, footer, keyboard) always go to the active engine
    private get engine(): ReaderEngineHandle | null {
        return this.paginated ? this.paginatedRef.current : this.seamlessRef.current;
    }

    private fail = (message: string) => {
        this.props.onError(message);
    };

    private handleRelocate = (detail: LocationDetail) => {
        if (typeof detail.fraction === "number") this.fraction = detail.fraction;
        this.props.onRelocate(detail);
    };

    private handleContentClick = () => {
        if (this.props.controlsOpen) this.props.onToggleControls();
        // a click anywhere in the content (outside the panel itself) closes
        // the floating table of contents
        if (this.props.tocOpen) this.props.onToggleToc();
    };

    // ── selection actions (on-device LLM) ───────────────────────────────

    private runSeq = 0;
    // the text the open result panel is working on: language changes and
    // panel-open re-runs act on this, not on the current DOM selection
    private lastSelection: SelectionInfo | null = null;

    private handleSelection = (info: SelectionInfo | null) => {
        const {aiResult} = this.state;
        // while a result panel is open, a new selection immediately reruns
        // the same action on the new text (e.g. translating paragraphs one
        // after another without touching the menu again)
        if (info && aiResult && info.text.trim()) {
            this.runAction(aiResult.action, info);
            return;
        }
        this.setState({selection: info});
    };

    private runAction = (action: LlmActionName, from?: SelectionInfo, lang?: string) => {
        const sel = from ?? this.state.selection;
        if (!sel) return;
        const seq = ++this.runSeq;
        this.lastSelection = sel;
        // no explicit cancel here: llm_generate already supersedes a running
        // request (the backend bumps its generation counter). An extra
        // cancel could arrive after the new request started and kill it.
        const targetLang = lang ?? this.props.translateLang;
        this.setState({selection: null, aiResult: {action, text: "", loading: true, error: null}});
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
            try {
                await runLlm(action, sel.text, (event) => {
                    if (this._disposed || seq !== this.runSeq) return;
                    if (event.type === "token") {
                        applyPiece(event.text);
                        this.setState({aiResult: {action, text: acc, loading: true, error: null}});
                    } else if (event.type === "done") {
                        // the backend already trims: identical to what the
                        // stream showed, so the panel never reflows here
                        this.setState({aiResult: {action, text: acc || event.text, loading: false, error: null}});
                    } else if (event.type === "error") {
                        if (/cancelled/i.test(event.message)) {
                            this.setState({aiResult: null});
                        } else {
                            this.setState({aiResult: {action, text: "", loading: false, error: event.message}});
                        }
                    } else if (event.type === "status") {
                        // first start: the model downloads right in the panel
                        if (event.phase === "download") {
                            const pct = event.progress != null
                                ? ` ${Math.round(event.progress * 100)}%`
                                : "";
                            this.setState({aiResult: {action, text: `Downloading model…${pct}`, loading: true, error: null}});
                        } else {
                            this.setState({aiResult: {action, text: "", loading: true, error: null}});
                        }
                    }
                }, targetLang, this.props.llmModel);
            } catch (e) {
                if (this._disposed || seq !== this.runSeq) return;
                this.setState({
                    aiResult: {action, text: "", loading: false, error: String((e as Error)?.message ?? e)},
                });
            }
        })();
    };

    private changeTranslateLang = (lang: string) => {
        this.props.onTranslateLang(lang);
        // rerun whatever the open panel is showing in the new language
        if (this.state.aiResult && this.lastSelection) {
            this.runAction(this.state.aiResult.action, this.lastSelection, lang);
        }
    };

    private closeResult = () => {
        if (this.state.aiResult?.loading) void cancelLlm();
        this.setState({aiResult: null});
    };

    private onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.preventDefault();
            // Escape peels overlays first: AI panel, selection popup, book
            if (this.state.aiResult) {
                this.closeResult();
                return;
            }
            if (this.state.selection) {
                this.setState({selection: null});
                return;
            }
            this.props.onClose();
        } else if (e.key === "ArrowLeft") this.engine?.go(-1);
        else if (e.key === "ArrowRight") this.engine?.go(1);
    };

    private goTo = (href: string) => {
        this.engine?.goTo(href);
    };

    componentDidUpdate(prev: BookReaderProps) {
        // an engine switch moves the selection DOM-wise; the floating menu
        // would point at a stale spot
        if (prev.flowMode !== this.props.flowMode && this.state.selection) {
            this.setState({selection: null});
        }
    }

    render() {
        const {
            session,
            savedPosition,
            toc,
            tocOpen,
            controlsOpen,
            flowMode,
            textScale,
            lineHeight,
            readingBackground,
            progress,
            onToggleToc,
            onToggleControls,
            onToggleFlow,
            onClose,
            onTextScale,
            onLineHeight,
            onReadingBackground,
        } = this.props;
        const {book, fixedLayout} = this.state;
        const engineProps = {
            book,
            savedPosition,
            initialFraction: this.fraction,
            textScale,
            lineHeight,
            readingBackground,
            onRelocate: this.handleRelocate,
            onContentClick: this.handleContentClick,
            onSelection: this.handleSelection,
            selectionMenuOpen: !!this.state.selection,
            overlayOpen: tocOpen || controlsOpen,
            onError: this.fail,
        };
        return (
            <>
                <Navbar className="topbar topbar-plain">
                    <Navbar.Brand>
                        <Navbar.Item renderAs="div">
                            <Button
                                size="small"
                                className="back-btn"
                                title="Back to files"
                                onClick={onClose}
                            >
                                <FaChevronLeft/>
                            </Button>
                        </Navbar.Item>
                        <Navbar.Item renderAs="div">
                            <Button
                                size="small"
                                color={tocOpen ? "primary" : undefined}
                                className="toc-toggle"
                                title={tocOpen ? "Hide table of contents" : "Show table of contents"}
                                onClick={onToggleToc}
                                disabled={!toc.length}
                            >
                                <FaListUl/>
                            </Button>
                        </Navbar.Item>
                    </Navbar.Brand>
                    <div className="book-title" title={session.name}>
                        {session.name}
                    </div>
                    <Navbar.Item renderAs="div" className="gear-slot">
                        <Button
                            size="small"
                            color={controlsOpen ? "primary" : undefined}
                            className="gear-btn"
                            title={controlsOpen ? "Hide settings" : "Show settings"}
                            onClick={onToggleControls}
                        >
                            <FaGear/>
                        </Button>
                    </Navbar.Item>
                </Navbar>

                {controlsOpen && (
                    <div className="topbar-row2">
                        <ReaderControls
                            flowMode={flowMode}
                            textScale={textScale}
                            lineHeight={lineHeight}
                            readingBackground={readingBackground}
                            llmModel={this.props.llmModel}
                            onOpenModelPicker={this.props.onOpenModelPicker}
                            onTextScale={onTextScale}
                            onLineHeight={onLineHeight}
                            onReadingBackground={onReadingBackground}
                            onToggleFlow={onToggleFlow}
                        />
                    </div>
                )}

                <div className={"reader" + (fixedLayout ? " fixed-full" : "")}>
                    {tocOpen && (
                        <aside className="toc-panel">
                            <Menu>
                                <Menu.List>
                                    {toc.map((item, i) => (
                                        <Menu.List.Item
                                            key={i}
                                            style={{paddingLeft: `${(item.depth + 1) * 12}px`}}
                                            onClick={() => this.goTo(item.href)}
                                        >
                                            {item.label}
                                        </Menu.List.Item>
                                    ))}
                                </Menu.List>
                            </Menu>
                        </aside>
                    )}
                    {book &&
                        (this.paginated ? (
                            <PaginatedReader
                                key={`paginated:${session.name}`}
                                ref={this.paginatedRef}
                                fixedLayout={fixedLayout}
                                {...engineProps}
                            />
                        ) : (
                            <SeamlessReader
                                key={`seamless:${session.name}`}
                                ref={this.seamlessRef}
                                {...engineProps}
                            />
                        ))}
                </div>

                {!fixedLayout && (
                    <footer className="reader-footer">
                        <div className="progress-wrap">
                            <Progress
                                className="reader-progress"
                                color="primary"
                                max={100}
                                value={progress}
                            />
                            <span className="reader-percent">{progress}%</span>
                        </div>
                    </footer>
                )}

                <SelectionActions
                    selection={this.state.selection}
                    result={this.state.aiResult}
                    translateLang={this.props.translateLang}
                    textScale={this.props.textScale}
                    lineHeight={this.props.lineHeight}
                    onAction={this.runAction}
                    onCloseResult={this.closeResult}
                    onTranslateLang={this.changeTranslateLang}
                    onDismiss={() => this.setState({selection: null})}
                />
            </>
        );
    }
}
