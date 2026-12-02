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
import {SeamlessReader} from "./BookReader/SeamlessReader";
import {PaginatedReader} from "./BookReader/PaginatedReader";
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
}

export class BookReader extends Component<BookReaderProps, BookReaderState> {
    state: BookReaderState = {book: null, fixedLayout: false};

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

    private onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.preventDefault();
            this.props.onClose();
        } else if (e.key === "ArrowLeft") this.engine?.go(-1);
        else if (e.key === "ArrowRight") this.engine?.go(1);
    };

    private goTo = (href: string) => {
        this.engine?.goTo(href);
    };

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
            </>
        );
    }
}
