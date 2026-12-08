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

// Paginated engine: foliate's own paginator, one section at a time. Used for
// paginated flow mode and for fixed-layout (pre-paginated) books.

import { Component, createRef } from "preact/compat";
import { textScaleCss } from "../books";
import type { ReadingPosition } from "../../settings";
import type {
  FoliateBook,
  LocationDetail,
  ReaderEngineHandle,
} from "../BookReader";
import type { SelectionInfo } from "./llm";
import {attachLongPress, selectRange, selectSentenceAt, selectionInfo} from "./sentence";
import { resolveBackground } from "./background";
// registers the <foliate-view> custom element
import "foliate-js/view.js";

export interface PaginatedReaderProps {
  book: FoliateBook;
  savedPosition: ReadingPosition | null;
  // fraction carried over when switching engines mid-read
  initialFraction: number;
  textScale: number;
  lineHeight: number;
  readingBackground: string;
  fixedLayout: boolean;
  onRelocate: (detail: LocationDetail) => void;
  onContentClick: () => void;
  // finished text selection inside this engine's flow (or null)
  onSelection?: (info: SelectionInfo | null) => void;
  // the AI menu is open: a plain content click only dismisses it
  selectionMenuOpen?: boolean;
  // toc/controls overlay was open at click time: just close it, no selection
  overlayOpen?: boolean;
  onError: (message: string) => void;
}

export class PaginatedReader
  extends Component<PaginatedReaderProps>
  implements ReaderEngineHandle
{
  private containerRef = createRef<HTMLDivElement>();
  private view: FoliateView | null = null;
  private fraction = 0;
  // the iframe of the most recently loaded frame: the default target of the
  // content wiring (a fixed-layout spread keeps one window per frame)
  private docWindow: Window | null = null;
  private cleanup: (() => void) | null = null;
  private destroyed = false;

  componentDidMount() {
    this.fraction = this.props.initialFraction;
    this.mount();
  }

  componentWillUnmount() {
    this.destroyed = true;
    this.cleanup?.();
    this.cleanup = null;
  }

  componentDidUpdate(prev: PaginatedReaderProps) {
    if (
      prev.textScale !== this.props.textScale ||
      prev.lineHeight !== this.props.lineHeight ||
      prev.readingBackground !== this.props.readingBackground
    ) {
      this.applyTypography();
    }
  }

  private mount() {
    const container = this.containerRef.current;
    if (!container) return;
    this.destroyed = false;
    container.replaceChildren();

    const view = document.createElement("foliate-view");
    this.view = view;
    container.style.background = resolveBackground(this.props.readingBackground);
    container.append(view);

    const onRelocateListener = (e: Event) => {
      const detail = (e as CustomEvent<LocationDetail>).detail;
      if (typeof detail.fraction === "number") {
        this.fraction = detail.fraction;
      }
      this.props.onRelocate(detail);
    };
    view.addEventListener("relocate", onRelocateListener);

    // wheel → page turns. The book content lives in the paginator's
    // internal iframe, so the listener goes on each loaded document;
    // deltas are accumulated so a single notch turns exactly one page.
    //
    // fixed-layout books render a two-page spread: foliate emits a `load`
    // event per frame, and the frames are sibling iframes whose events do
    // not bubble into each other. Every loaded frame therefore keeps its
    // own window here instead of replacing the previous one.
    const docWindows = new Set<Window>();
    let wheelAcc = 0;
    let wheelCooldown = 0;
    let wheelResetTimer: ReturnType<typeof setTimeout> | undefined;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const now = performance.now();
      if (now < wheelCooldown) return;
      const dy =
        e.deltaMode === 1
          ? e.deltaY * 40
          : e.deltaMode === 2
            ? e.deltaY * container.clientHeight
            : e.deltaY;
      wheelAcc += dy;
      clearTimeout(wheelResetTimer);
      wheelResetTimer = setTimeout(() => {
        wheelAcc = 0;
      }, 150);
      if (Math.abs(wheelAcc) < 80) return;
      const dir = wheelAcc > 0 ? 1 : -1;
      wheelAcc = 0;
      wheelCooldown = now + 150;
      void (dir > 0 ? view.next() : view.prev());
    };

    // per-iframe disposers (long-press handlers), cleared on every doc swap
    const disposersFrame: Array<() => void> = [];
    const { attachDocListeners, detachDocListeners } = this.contentWiring(
      disposersFrame,
    );

    const onRendererLoad = (e: Event) => {
      const win =
        (e as CustomEvent<{ doc?: Document }>).detail?.doc?.defaultView ?? null;
      if (!win) return;
      // keep every loaded frame wired up: a fixed-layout spread has two
      // iframes and the wheel/click handlers of one do not reach the other
      if (docWindows.has(win)) return;
      docWindows.add(win);
      this.docWindow = win;
      win.addEventListener("wheel", onWheel, { passive: false });
      attachDocListeners(win);
    };    // the view re-dispatches the renderer's `load` with {doc, index} and is
    // available before `open()` finishes (the renderer itself is not)
    view.addEventListener("load", onRendererLoad);

    void (async () => {
      try {
        await view.open(this.props.book);
        if (this.destroyed) return;
        const renderer = view.renderer as
          | (HTMLElement & { setStyles?: (css: string) => void })
          | null;
        renderer?.setStyles?.(
          textScaleCss(this.props.textScale, this.props.lineHeight) +
            `\nhtml, body { background: ${resolveBackground(this.props.readingBackground)} !important; }`,
        );
        // snapshot the position before init(): its first navigation emits
        // `relocate`, whose listener overwrites this.fraction, and the
        // carry-over below would then use the chapter-start fraction
        const carryFraction = this.fraction;
        const hasSessionFraction = carryFraction > 0.001;
        const savedCfi =
          !hasSessionFraction ? this.props.savedPosition?.cfi : undefined;
        if (savedCfi) {
          await view.init({ lastLocation: savedCfi });
        } else {
          await view.init({ showTextStart: !hasSessionFraction });
        }
        // restore the reading position after an engine switch
        if (!this.destroyed && hasSessionFraction) {
          await view.goToFraction(carryFraction);
        } else if (!this.destroyed && !savedCfi && this.props.savedPosition?.fraction) {
          // no CFI: the saved fraction is the only position we have.
          // When a CFI was restored it stays authoritative — it points at
          // the exact range, while the fraction is only page-level
          await view.goToFraction(this.props.savedPosition.fraction);
        }
      } catch (e) {
        if (!this.destroyed) {
          this.props.onError(
            "setupFoliate: " + String((e as Error)?.stack ?? e),
          );
        }
      }
    })();

    this.cleanup = () => {
      clearTimeout(wheelResetTimer);
      for (const win of docWindows) {
        win.removeEventListener("wheel", onWheel);
        detachDocListeners(win);
      }
      docWindows.clear();
      this.docWindow = null;
      view.removeEventListener("load", onRendererLoad);
      view.removeEventListener("relocate", onRelocateListener);
      // close() tears the renderer down (destroy + unload); remove() alone
      // would leave the paginator's observer and media listeners alive in
      // the detached shadow root
      try {
        view.close();
      } catch {
        // the renderer may not be initialized yet
      }
      view.remove();
      this.view = null;
    };
  }

  // ── content wiring for the paginator's iframes: selection reporting,
  // sentence pick on click / long-press and the context menu. The wheel
  // machinery stays in mount() — it shares the frame set and the
  // accumulator with the load/cleanup paths. ──────────────────────────────
  private contentWiring(disposersFrame: Array<() => void>) {
    // selection reporting and the native context menu inside the iframe:
    // selection rects live in the iframe viewport and are translated into
    // main-document coordinates by the frame's offset
    const reportIframeSelection = (win: Window | null = this.docWindow) => {
      if (!this.props.onSelection || !win) return;
      this.props.onSelection(
        selectionInfo(win.document, {
          translateRect: (rect) => {
            const frame = win.frameElement as HTMLElement | null;
            const offset = frame?.getBoundingClientRect();
            const left = rect.left + (offset?.left ?? 0);
            const top = rect.top + (offset?.top ?? 0);
            return {
              left,
              top,
              right: left + rect.width,
              bottom: top + rect.height,
              width: rect.width,
              height: rect.height,
            };
          },
        }),
      );
    };
    const onIframeContextMenu = (e: Event) => e.preventDefault();

    // click / long-press on a word → the sentence that contains it
    const selectIframeSentence = (e: MouseEvent, win: Window | null = this.docWindow) => {
      if (this.props.selectionMenuOpen || this.props.overlayOpen) return;
      const doc = win?.document;
      if (!doc) return;
      const link = (e.target as Element).closest?.("a");
      if (link) return;
      // report from the frame the selection was made in: a fixed-layout
      // spread keeps one selection document per frame
      if (selectSentenceAt(doc, e.clientX, e.clientY)) {
        reportIframeSelection(win);
      }
    };

    const attachDocListeners = (win: Window | null) => {
      if (!win) return;
      // the handlers work on the frame the event came from: a fixed-layout
      // spread has two iframes, and the selection lives in the one that
      // was actually interacted with
      const onPointerUp = () => reportIframeSelection(win);
      const onKeyUp = () => reportIframeSelection(win);
      // Android edits the selection through the native drag handles, which
      // never produce a pointerup inside the frame — selectionchange is the
      // only signal for the edited selection (debounced, the handles move
      // continuously)
      let selChangeTimer: ReturnType<typeof setTimeout> | undefined;
      const onSelectionChange = () => {
        clearTimeout(selChangeTimer);
        selChangeTimer = setTimeout(() => reportIframeSelection(win), 250);
      };
      const onClick = (e: MouseEvent) => {
        this.handleContentClick();
        selectIframeSentence(e, win);
      };
      win.addEventListener("pointerup", onPointerUp);
      win.addEventListener("keyup", onKeyUp);
      win.addEventListener("selectionchange", onSelectionChange);
      win.addEventListener("contextmenu", onIframeContextMenu);
      win.addEventListener("click", onClick);
      disposersFrame.push(() => {
        win.removeEventListener("pointerup", onPointerUp);
        win.removeEventListener("keyup", onKeyUp);
        win.removeEventListener("selectionchange", onSelectionChange);
        win.removeEventListener("click", onClick);
        clearTimeout(selChangeTimer);
      });
      disposersFrame.push(
        attachLongPress(win, () => win.document, (sentence) => {
          if (this.props.selectionMenuOpen) return;
          selectRange(win.document, sentence.range);
          reportIframeSelection(win);
        }),
      );
    };
    const detachDocListeners = (win: Window | null) => {
      if (win) {
        win.removeEventListener("contextmenu", onIframeContextMenu);
      }
      for (const dispose of disposersFrame.splice(0)) dispose();
    };

    return { attachDocListeners, detachDocListeners };
  }

  private applyTypography() {
    const scale = this.props.textScale;
    const lineHeight = this.props.lineHeight;
    const background = resolveBackground(this.props.readingBackground);
    // the container behind the view is painted too: the foliate view
    // renders after the book opens, before that the gap would show
    const container = this.containerRef.current;
    if (container) container.style.background = background;
    if (this.props.fixedLayout) return;
    const renderer = this.view?.renderer as
      | (HTMLElement & { setStyles?: (css: string) => void })
      | null
      | undefined;
    renderer?.setStyles?.(
      textScaleCss(scale, lineHeight) +
        `\nhtml, body { background: ${background} !important; }`,
    );
  }

  // keyboard and footer navigation
  go = (dir: -1 | 1) => {
    void (dir === -1 ? this.view?.goLeft() : this.view?.goRight());
  };

  goTo = (href: string) => {
    void this.view?.goTo(href);
  };

  private handleContentClick = () => {
    this.props.onContentClick();
  };

  render() {
    return <div className="reader-container" ref={this.containerRef} />;
  }
}
