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

// Screen 2 shell: owns the whole reading session. It parses the book, loads
// the persisted preferences and the saved position, chooses an engine and
// renders the chrome (toolbar, table of contents, controls, footer). The
// reading engines themselves live in ./BookReader/SeamlessReader and
// ./BookReader/PaginatedReader, the AI selection actions in
// ./BookReader/SelectionRunner, and the chrome pieces in ./BookReader/*.

import {Component, createRef} from "preact/compat";
import {ReaderControls} from "./ReaderControls";
import type {ReaderControlsValues} from "./ReaderControls";
import {SelectionActions, TRANSLATE_LANGUAGES} from "./SelectionActions";
import {SeamlessReader} from "./BookReader/SeamlessReader";
import {PaginatedReader} from "./BookReader/PaginatedReader";
import {ReaderTopbar} from "./BookReader/ReaderTopbar";
import {TocPanel} from "./BookReader/TocPanel";
import {ReaderFooter} from "./BookReader/ReaderFooter";
import {SelectionRunner} from "./BookReader/SelectionRunner";
import {normalizeBackground} from "./BookReader/background";
import type {AiResult, SelectionInfo} from "./BookReader/llm";
import {cancelLlm} from "./BookReader/llm";
import type {FlatTocItem, TocItem} from "./books";
import {flattenToc} from "./books";
import {
    getLineHeight,
    getReadingBackground,
    getReadingPosition,
    getTextScale,
    getTocOpen,
    getTranslateLang,
    getLlmGpu,
    saveReadingPosition,
    saveTocOpen,
    saveTranslateLang,
    saveLlmGpu,
    type ReadingPosition,
    type GpuMode,
} from "../settings";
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

// one open reading session, handed over by the library screen; positionKey
// is the storage key the position is loaded and saved under
export interface ReadingSession {
    name: string;
    data: Uint8Array;
    positionKey: string;
}

interface BookReaderProps {
    session: ReadingSession;
    llmModel: string;
    onOpenModelPicker: () => void;
    onClose: () => void;
    onError: (message: string) => void;
}

interface BookReaderState {
    book: FoliateBook;
    fixedLayout: boolean;
    // finished text selection the AI popup floats over
    selection: SelectionInfo | null;
    aiResult: AiResult | null;
    // ── reading-session state, owned by the reader ──
    toc: FlatTocItem[];
    tocOpen: boolean;
    controlsOpen: boolean;
    flowMode: FlowMode;
    textScale: number;
    lineHeight: number;
    readingBackground: string;
    translateLang: string;
    // the user's GPU preference for the on-device model ("auto"|"cpu"|"gpu")
    llmGpu: GpuMode;
    progress: number;
    savedPosition: ReadingPosition | null;
    // the engines read savedPosition and the preferences at mount, so they
    // only render once the persisted values have been loaded
    sessionReady: boolean;
}

// a persisted numeric preference is accepted only inside its range
const inRange = (value: number | null, min: number, max: number): number | null =>
    value != null && value >= min && value <= max ? value : null;

export class BookReader extends Component<BookReaderProps, BookReaderState> {
    state: BookReaderState = {
        book: null,
        fixedLayout: false,
        selection: null,
        aiResult: null,
        toc: [],
        tocOpen: false,
        controlsOpen: false,
        flowMode: "scrolled",
        textScale: 1,
        lineHeight: 1.6,
        readingBackground: "#ffffff",
        translateLang: "English",
        llmGpu: "auto",
        progress: 0,
        savedPosition: null,
        sessionReady: false,
    };

    private _disposed = false;
    private seamlessRef = createRef<SeamlessReader>();
    private paginatedRef = createRef<PaginatedReader>();
    // last known reading fraction, handed to the next engine on a mode switch
    private fraction = 0;
    // where the position is stored and what is currently saved in it
    // (field initializers run after super(), so props are available)
    private positionKey = this.props.session.positionKey;
    private position: ReadingPosition = {};
    private positionSaveTimer: ReturnType<typeof setTimeout> | undefined;

    // the AI actions over a selection: the runner owns the stream handling,
    // the reader only mirrors its results into the state
    private runner = new SelectionRunner({
        translateLang: () => this.state.translateLang,
        llmModel: () => this.props.llmModel,
        gpuMode: () => this.state.llmGpu,
        currentSelection: () => this.state.selection,
        currentResult: () => this.state.aiResult,
        patchResult: (result) => this.setState({aiResult: result}),
        setSelection: (info) => this.setState({selection: info}),
        disposed: () => this._disposed,
    });

    componentDidMount() {
        document.addEventListener("keydown", this.onKey);
        // hardware back on Android: the reader is open, so back closes the
        // book. Without the handler the native side moves the task to the
        // background (MainActivity checks for the function's existence).
        (window as any).__androidBackHandler = () => {
            this.props.onClose();
            return true;
        };
        void this.restoreSessionState();
        this.parseBook();
    }

    componentWillUnmount() {
        this._disposed = true;
        document.removeEventListener("keydown", this.onKey);
        delete (window as any).__androidBackHandler;
        clearTimeout(this.positionSaveTimer);
        // flush the pending debounced save: closing the book must not lose
        // the last position
        void saveReadingPosition(this.positionKey, this.position);
        // stop a running generation: the backend would otherwise keep the
        // model busy (CPU/RAM) and block the next request
        if (this.state.aiResult?.loading) void cancelLlm();
    }

    // the reader owns its session state: restore the persisted preferences
    // and the saved position before the engines mount (they read both at
    // mount, a later update would not restore the position)
    private restoreSessionState = async () => {
        const [position, textScale, lineHeight, background, tocOpen, lang, gpu] =
            await Promise.all([
                getReadingPosition(this.positionKey).catch((e) => {
                    this.fail("getReadingPosition: " + String(e));
                    return null;
                }),
                getTextScale().catch(() => null),
                getLineHeight().catch(() => null),
                getReadingBackground().catch(() => null),
                getTocOpen().catch(() => null),
                getTranslateLang().catch(() => null),
                getLlmGpu().catch(() => null),
            ]);
        if (this._disposed) return;
        const scale = inRange(textScale, 0.5, 3);
        const height = inRange(lineHeight, 1.0, 3.0);
        this.setState({
            savedPosition: position ?? null,
            sessionReady: true,
            ...(scale && {textScale: scale}),
            ...(height && {lineHeight: height}),
            ...(background && {
                // older builds stored the panel preset as a surface token;
                // migrate it in memory so the panel swatch lights up
                readingBackground: normalizeBackground(background),
            }),
            ...(tocOpen != null && {tocOpen}),
            // only accept languages the picker actually offers
            ...(lang && TRANSLATE_LANGUAGES.includes(lang) && {translateLang: lang}),
            ...(gpu && {llmGpu: gpu}),
        });
    };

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
                this.setState({
                    book: parsed,
                    fixedLayout,
                    toc: flattenToc((parsed.toc ?? []) as TocItem[]),
                });
            } catch (e) {
                if (!this._disposed) this.fail("parseBook: " + String((e as Error)?.stack ?? e));
            }
        })();
    }

    private get paginated() {
        return this.state.fixedLayout || this.state.flowMode === "paginated";
    }

    // commands (TOC, footer, keyboard) always go to the active engine
    private get engine() {
        return this.paginated ? this.paginatedRef.current : this.seamlessRef.current;
    }

    private fail = (message: string) => {
        this.props.onError(message);
    };

    private handleRelocate = (detail: LocationDetail) => {
        if (typeof detail.fraction === "number") this.fraction = detail.fraction;
        this.setState({
            progress: Math.round((detail.fraction ?? 0) * 100),
        });
        this.position = {
            cfi: detail.cfi ?? this.position.cfi,
            fraction: detail.fraction ?? this.position.fraction,
        };
        clearTimeout(this.positionSaveTimer);
        this.positionSaveTimer = setTimeout(() => {
            if (this.positionKey) {
                void saveReadingPosition(this.positionKey, this.position);
            }
        }, 1500);
    };

    private handleContentClick = () => {
        if (this.state.controlsOpen) this.toggleControls();
        // a click anywhere in the content (outside the panel itself) closes
        // the floating table of contents
        if (this.state.tocOpen) this.toggleToc();
    };

    private toggleToc = () => {
        const next = !this.state.tocOpen;
        this.setState({tocOpen: next});
        void saveTocOpen(next);
    };

    private toggleControls = () => {
        this.setState({controlsOpen: !this.state.controlsOpen});
    };

    // the strip clamps and persists its settings; the session only takes the
    // resulting values
    private handleControlsChange = (patch: Partial<ReaderControlsValues>) => {
        this.setState(patch);
    };

    private handleGpuModeChange = (mode: GpuMode) => {
        this.setState({llmGpu: mode});
        void saveLlmGpu(mode);
        // the next generation reads the dep at call time; a rerun of the
        // open panel is NOT forced here — switching the GPU mid-answer
        // would waste the in-flight request
    };

    private changeTranslateLang = (lang: string) => {
        this.setState({translateLang: lang});
        void saveTranslateLang(lang);
        // rerun whatever the open panel is showing in the new language
        if (this.state.aiResult && this.runner.lastSelection) {
            this.runner.run(this.state.aiResult.action, this.runner.lastSelection, lang);
        }
    };

    private dismissSelection = () => {
        this.setState({selection: null});
    };

    private onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.preventDefault();
            // Escape peels overlays first: AI panel, selection popup, book
            if (this.state.aiResult) {
                this.runner.close();
                return;
            }
            if (this.state.selection) {
                this.dismissSelection();
                return;
            }
            this.props.onClose();
        } else if (e.key === "ArrowLeft") this.engine?.go(-1);
        else if (e.key === "ArrowRight") this.engine?.go(1);
    };

    private goTo = (href: string) => {
        this.engine?.goTo(href);
    };

    private handleTocClick = (item: FlatTocItem) => {
        this.goTo(item.href);
    };

    componentDidUpdate(_prevProps: BookReaderProps, prevState: BookReaderState) {
        // an engine switch moves the selection DOM-wise; the floating menu
        // would point at a stale spot
        if (prevState.flowMode !== this.state.flowMode && this.state.selection) {
            this.dismissSelection();
        }
    }

    render() {
        const {session, llmModel, onOpenModelPicker} = this.props;
        const {
            book,
            fixedLayout,
            toc,
            tocOpen,
            controlsOpen,
            flowMode,
            textScale,
            lineHeight,
            readingBackground,
            llmGpu,
            progress,
            sessionReady,
        } = this.state;
        const engineProps = {
            book,
            savedPosition: this.state.savedPosition,
            initialFraction: this.fraction,
            textScale,
            lineHeight,
            readingBackground,
            onRelocate: this.handleRelocate,
            onContentClick: this.handleContentClick,
            onSelection: this.runner.handleSelection,
            selectionMenuOpen: !!this.state.selection,
            overlayOpen: tocOpen || controlsOpen,
            onError: this.fail,
        };
        return (
            <>
                <ReaderTopbar
                    bookTitle={session.name}
                    tocCount={toc.length}
                    tocOpen={tocOpen}
                    controlsOpen={controlsOpen}
                    onBack={this.props.onClose}
                    onToggleToc={this.toggleToc}
                    onToggleControls={this.toggleControls}
                />

                {controlsOpen && (
                    <div className="topbar-row2">
                        <ReaderControls
                            flowMode={flowMode}
                            textScale={textScale}
                            lineHeight={lineHeight}
                            readingBackground={readingBackground}
                            llmModel={llmModel}
                            gpuMode={llmGpu}
                            onGpuModeChange={this.handleGpuModeChange}
                            onOpenModelPicker={onOpenModelPicker}
                            onChange={this.handleControlsChange}
                        />
                    </div>
                )}

                <div className={"reader" + (fixedLayout ? " fixed-full" : "")}>
                    {tocOpen && <TocPanel toc={toc} onTocClick={this.handleTocClick}/>}
                    {book && sessionReady &&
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

                {!fixedLayout && <ReaderFooter progress={progress}/>}

                <SelectionActions
                    selection={this.state.selection}
                    result={this.state.aiResult}
                    translateLang={this.state.translateLang}
                    textScale={textScale}
                    lineHeight={lineHeight}
                    onAction={this.runner.run}
                    onCloseResult={this.runner.close}
                    onTranslateLang={this.changeTranslateLang}
                    onDismiss={this.dismissSelection}
                />
            </>
        );
    }
}
