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

import { Component, createRef } from "preact/compat";
import { openUrl } from "@tauri-apps/plugin-opener";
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
// registers the <foliate-view> custom element
import "foliate-js/view.js";
import type { FlatTocItem, TocItem } from "./books";
import { flattenToc, textScaleCss } from "./books";
import type { ReadingPosition } from "../settings";
import { ReaderControls } from "./ReaderControls";
import "./BookReader.scss";

// ── screen 2: book reader ──────────────────────────────────────────────────

export type FlowMode = "scrolled" | "paginated";

export interface LocationDetail {
  fraction?: number;
  cfi?: string;
  tocItem?: { label: string } | null;
  chapter?: string;
  sectionIndex?: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FoliateBook = any;

interface TocMapEntry {
  index: number;
  label: string;
  depth: number;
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
  engine: "seamless" | "foliate" | null;
  fixedLayout: boolean;
}

export class BookReader extends Component<BookReaderProps, BookReaderState> {
  state: BookReaderState = { book: null, engine: null, fixedLayout: false };

  private _disposed = false;
  private _teardown: (() => void) | null = null;

  containerRef = createRef<HTMLDivElement>();
  view: FoliateView | null = null;
  flow: HTMLElement | null = null;
  bookObj: FoliateBook = null;
  rendered = new Map<number, HTMLElement>();
  secIdToIndex = new Map<string, number>();
  tocMap: TocMapEntry[] = [];
  fraction = 0;

  // late-bound engine internals, used by TOC navigation
  ensureWindow: (center: number) => void = () => {};
  contentTop: (el: HTMLElement) => number = () => 0;

  private fail = (message: string) => {
    this.props.onError(message);
  };

  componentDidMount() {
    document.addEventListener("keydown", this.onKey);
    this.parseBook();
  }

  componentWillUnmount() {
    this._disposed = true;
    this.teardownEngine();
    document.removeEventListener("keydown", this.onKey);
  }

  componentDidUpdate(prevProps: BookReaderProps, prevState: BookReaderState) {
    const bookChanged = this.state.book !== prevState.book;
    const flowChanged = this.props.flowMode !== prevProps.flowMode;

    if (bookChanged) this.buildTocMap();

    if (bookChanged || flowChanged) this.updateEngine();

    if (this.state.engine !== prevState.engine || bookChanged) {
      this.teardownEngine();
      if (this.state.engine === "seamless" && this.state.book) {
        this.setupSeamless();
      } else if (this.state.engine === "foliate" && this.state.book) {
        this.setupFoliate();
      }
    }

    if (
      this.props.textScale !== prevProps.textScale ||
      this.props.lineHeight !== prevProps.lineHeight ||
      this.props.readingBackground !== prevProps.readingBackground
    ) {
      this.applyTypography();
    }
  }

  private parseBook() {
    const session = this.props.session;
    void (async () => {
      try {
        const { makeBook } = await import("foliate-js/view.js");
        const parsed = await makeBook(
          new File([session.data as BlobPart], session.name),
        );
        if (this._disposed) return;
        this.bookObj = parsed;
        const isMobiLike = !!parsed.mobi;
        const fixedLayout =
          parsed.rendition?.layout === "pre-paginated" && !isMobiLike;
        this.setState({ book: parsed, fixedLayout });
        this.props.onLoaded(flattenToc((parsed.toc ?? []) as TocItem[]));
      } catch (e) {
        if (!this._disposed) this.fail("parseBook: " + String((e as Error)?.stack ?? e));
      }
    })();
  }

  private buildTocMap() {
    const book = this.state.book;
    if (!book) return;
    void (async () => {
      const map: TocMapEntry[] = [];
      for (const item of flattenToc((book.toc ?? []) as TocItem[])) {
        try {
          const { index } = await book.resolveHref(item.href);
          map.push({ index, label: item.label, depth: item.depth });
        } catch {
          // skip unresolvable TOC entries
        }
      }
      if (!this._disposed) this.tocMap = map;
    })();
  }

  private updateEngine() {
    const book = this.state.book;
    if (!book) return;
    // MOBI/AZW3 may carry a `fixedLayout` EXTH flag (e.g. converted
    // fixed-layout EPUBs), but their sections render fine as flowing text;
    // ignore the flag for them so scrolled mode stays seamless
    const isMobiLike = !!book.mobi;
    const fixed = book.rendition?.layout === "pre-paginated" && !isMobiLike;
    const engine =
      fixed || this.props.flowMode === "paginated" ? "foliate" : "seamless";
    if (engine !== this.state.engine) this.setState({ engine });
  }

  private teardownEngine() {
    this._teardown?.();
    this._teardown = null;
  }

  // presets may reference theme tokens (var(--md-*)); CSS variables do not
  // cross into the paginator's iframes, so resolve them to concrete colors
  private resolveBackground(background: string): string {
    const match = background.match(/^var\((--[\w-]+)\)$/);
    if (!match) return background;
    return getComputedStyle(document.documentElement)
      .getPropertyValue(match[1])
      .trim();
  }

  private applyTypography() {
    const scale = this.props.textScale;
    const lineHeight = this.props.lineHeight;
    const background = this.resolveBackground(this.props.readingBackground);
    if (this.state.engine === "seamless") {
      const flow = this.flow;
      const container = this.containerRef.current;
      if (!flow || !container) return;
      const anchor =
        container.scrollHeight > 0
          ? (container.scrollTop + container.clientHeight * 0.3) /
            container.scrollHeight
          : 0;
      flow.style.fontSize = `${16 * scale}px`;
      flow.style.lineHeight = String(lineHeight);
      // the background goes on the container too: the flow is only as tall
      // as its content, the area below it (and above, before the first
      // section fills) would otherwise show the default surface color
      flow.style.background = background;
      container.style.background = background;
      container.scrollTop = Math.max(
        0,
        anchor * container.scrollHeight - container.clientHeight * 0.3,
      );
    } else if (this.state.engine === "foliate") {
      // the container behind the view is painted too: the foliate view
      // renders after the book opens, before that the gap would show
      const foliateContainer = this.containerRef.current;
      if (foliateContainer) foliateContainer.style.background = background;
      if (this.state.fixedLayout) {
        return;
      }
      const renderer = this.view?.renderer as
        | (HTMLElement & { setStyles?: (css: string) => void })
        | null
        | undefined;
      renderer?.setStyles?.(
        textScaleCss(scale, lineHeight) +
          `\nhtml, body { background: ${background} !important; }`,
      );
    }
  }

  // ── seamless engine: a floating window of three sections (previous,
  // current, next) in one scroll container. The window slides as the user
  // scrolls across section boundaries; leaving sections are unloaded and
  // upcoming ones are rendered in the background ──
  private setupSeamless() {
    const container = this.containerRef.current!;
    container.replaceChildren();
    // the whole book flow lives in this wrapper; the text scale is applied
    // as font-size so the layout grows naturally and stays consistent with
    // scrollTop at any scale (CSS zoom splits the coordinate spaces)
    const flow = document.createElement("div");
    flow.className = "book-flow";
    flow.style.fontSize = `${16 * this.props.textScale}px`;
    flow.style.lineHeight = String(this.props.lineHeight);
    flow.style.background = this.props.readingBackground;
    this.flow = flow;
    // paint the container too: the preset must cover the whole reading
    // area from the very first render, not only after a control change
    container.style.background = this.props.readingBackground;
    container.append(flow);
    let cancelled = false;
    const disposers: Array<() => void> = [];
    const loaded: number[] = [];
    const rendered = this.rendered;

    const sections: Array<{
      id?: unknown;
      size?: number;
      linear?: string;
      load?: () => Promise<string>;
      unload?: () => void;
    }> = this.state.book?.sections ?? [];
    const totalSize =
      sections.reduce((acc: number, s) => acc + (s?.size ?? 1), 0) || 1;
    const cum: number[] = [];
    let acc = 0;
    for (const s of sections) {
      cum.push(acc);
      acc += s?.size ?? 1;
    }
    const sizeOf = (i: number) => sections[i]?.size ?? 1;

    const secIdToIndex = new Map<string, number>();
    sections.forEach((section: { id?: unknown }, index: number) => {
      if (section?.id != null) secIdToIndex.set(String(section.id), index);
    });
    this.secIdToIndex = secIdToIndex;

    const estimateHeight = (i: number) =>
      Math.max(160, Math.round(sizeOf(i) / 5));

    // rect-based positions, consistent with scrollTop at any text scale
    const contentTop = (el: HTMLElement) => {
      const flowEl = this.flow;
      if (!flowEl) return 0;
      return (
        el.getBoundingClientRect().top - flowEl.getBoundingClientRect().top
      );
    };
    this.contentTop = contentTop;

    let fillChain: Promise<void> = Promise.resolve();

    // place a sized placeholder immediately (so window shifts stay
    // synchronous), then fill it with real content in the background
    function ensureRendered(i: number): HTMLElement {
      const existing = rendered.get(i);
      if (existing) return existing;
      const el = document.createElement("div");
      el.className = "seamless-section loading";
      el.style.height = `${estimateHeight(i)}px`;
      el.dataset.index = String(i);
      let next: [number, HTMLElement] | undefined;
      for (const [j, other] of rendered) {
        if (j > i && (next === undefined || j < next[0])) next = [j, other];
      }
      if (next) flow.insertBefore(el, next[1]);
      else flow.append(el);
      rendered.set(i, el);
      fillChain = fillChain.then(() =>
        cancelled
          ? undefined
          : fillSection(i, el).catch((e) => {
              console.error(`seamless: section ${i} failed`, e);
              el.classList.remove("loading");
              el.style.height = "";
              el.textContent = `⚠ Failed to load section ${i + 1}`;
            }),
      );
      return el;
    }

    async function fillSection(i: number, el: HTMLElement) {
      // the section may have been evicted from the window while queued:
      // filling a detached element would corrupt the scroll compensation
      if (!el.isConnected) return;
      const section = sections[i];
      const load = section?.load;
      if (!load) return;
      // section.load() returns a document URL with all resources
      // (css, images) rewritten to blob URLs
      const url = await load.call(section);
      if (cancelled) return;
      const html = await (await fetch(url)).text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      // drop the section's own styling: styles of different sections would
      // clash in one document; our own reader typography applies instead
      doc
        .querySelectorAll("style, link, script, meta, title")
        .forEach((node) => node.remove());
      // strip inline background declarations: blocks carrying their own
      // `style="background: ..."` or `bgcolor` would paint white patches
      // over the reading background
      doc.querySelectorAll("*").forEach((node) => {
        const el = node as HTMLElement & { removeAttribute?: (a: string) => void };
        el.style?.removeProperty("background");
        el.style?.removeProperty("background-color");
        el.removeAttribute?.("bgcolor");
        el.removeAttribute?.("background");
      });
      // namespace ids and rewrite internal links so cross-section
      // references keep working inside the merged document
      const prefix = `s${i}-`;
      doc.querySelectorAll("[id]").forEach((node) => {
        node.id = prefix + node.id;
      });
      doc.querySelectorAll("a[href]").forEach((node) => {
        const href = node.getAttribute("href") ?? "";
        if (/^(https?:|mailto:|tel:)/i.test(href)) return;
        const hashIndex = href.indexOf("#");
        if (hashIndex > 0) {
          node.setAttribute("href", `#${prefix}${href.slice(hashIndex + 1)}`);
        } else if (hashIndex === 0) {
          node.setAttribute("href", `#${prefix}${href.slice(1)}`);
        } else {
          // link to another section file: resolve it on click
          node.setAttribute("data-href", href);
          node.setAttribute("href", "#");
        }
      });
      const oldHeight = el.offsetHeight;
      const wasAbove =
        contentTop(el) + el.offsetHeight <= container.scrollTop + 1;
      const fragment = document.createDocumentFragment();
      fragment.append(...Array.from(doc.body.childNodes));
      el.replaceChildren(fragment);
      el.classList.remove("loading");
      el.style.height = "";
      if (!el.childNodes.length) {
        el.textContent = `⚠ Empty section ${i + 1}`;
      }
      // keep the viewport stable when a section fully above the view
      // changes size
      if (!cancelled && el.isConnected && wasAbove) {
        container.scrollTop += el.offsetHeight - oldHeight;
      }
      loaded.push(i);
    }

    let current = -1;

    const ensureWindow = (center: number) => {
      const clamped = Math.max(0, Math.min(center, sections.length - 1));
      // remember the section covering the viewport top edge: after the
      // window slides, put it back at the same position. This keeps the
      // view stable during natural scrolling AND does not fight
      // programmatic jumps (a compensation tied to removed sections would
      // undo a jump, since everything behind it is "above the viewport")
      const scrollTop = container.scrollTop;
      let anchor: HTMLElement | null = null;
      let anchorTop = 0;
      for (const [, el] of rendered) {
        const top = contentTop(el);
        if (top <= scrollTop && top + el.offsetHeight > scrollTop) {
          anchor = el;
          anchorTop = top;
          break;
        }
      }
      current = clamped;
      const want = new Set<number>();
      // the target section as the window center: one section before it,
      // two after (topUp() extends forward while scrolling)
      if (clamped - 1 >= 0) want.add(clamped - 1);
      for (let i = clamped; i < sections.length && want.size < 4; i++) {
        want.add(i);
      }
      for (const [i, el] of [...rendered]) {
        if (!want.has(i)) {
          el.remove();
          rendered.delete(i);
        }
      }
      for (const i of want) ensureRendered(i);
      if (anchor && anchor.isConnected) {
        container.scrollTop += contentTop(anchor) - anchorTop;
      }
    };
    this.ensureWindow = ensureWindow;

    // keep at least ~1.5 screens of content ahead of the viewport: needed
    // near the start and when sections are shorter than the viewport
    const topUp = () => {
      let last = -1;
      for (const i of rendered.keys()) {
        if (i > last) last = i;
      }
      if (last >= sections.length - 1) return;
      let space =
        container.scrollHeight -
        (container.scrollTop + container.clientHeight);
      while (
        space < container.clientHeight * 1.5 &&
        last < sections.length - 1
      ) {
        last += 1;
        space += ensureRendered(last).offsetHeight;
      }
    };

    const sectionAt = (mid: number): number => {
      for (const [i, el] of rendered) {
        const top = contentTop(el);
        if (mid >= top && mid < top + el.offsetHeight) {
          return i;
        }
      }
      // mid is inside a not-yet-filled area: pick the nearest known section
      let best: number | null = null;
      for (const [i, el] of rendered) {
        if (contentTop(el) <= mid) best = i;
      }
      return best ?? current;
    };

    const onScroll = () => {
      const mid = container.scrollTop + container.clientHeight / 2;
      ensureWindow(sectionAt(mid));
      topUp();
      const i = current >= 0 ? current : 0;
      const el = rendered.get(i);
      const within =
        el && el.offsetHeight > 0
          ? Math.max(0, Math.min(1, (mid - contentTop(el)) / el.offsetHeight))
          : 0;
      const fraction = (cum[i] + within * sizeOf(i)) / totalSize;
      this.fraction = fraction;
      const label = [...this.tocMap]
        .reverse()
        .find((entry) => entry.index <= i)?.label;
      this.props.onRelocate({ fraction, sectionIndex: i, chapter: label });
    };
    container.addEventListener("scroll", onScroll);
    disposers.push(() => container.removeEventListener("scroll", onScroll));

    const onClick = (e: MouseEvent) => {
      this.contentClickListener();
      const link = (e.target as Element).closest("a");
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute("href") ?? "";
      if (/^https?:/i.test(href)) {
        void openUrl(href);
        return;
      }
      const dataHref = link.getAttribute("data-href");
      if (dataHref) {
        this.goTo(dataHref);
        return;
      }
      if (href.startsWith("#")) {
        container
          .querySelector(`[id="${CSS.escape(href.slice(1))}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    container.addEventListener("click", onClick);
    disposers.push(() => container.removeEventListener("click", onClick));

    // initial window and position restore (after an engine switch or
    // opening a book with a previously saved position)
    if (this.fraction <= 0.001 && (this.props.savedPosition?.fraction ?? 0) > 0) {
      this.fraction = this.props.savedPosition!.fraction!;
    }
    {
      const f = this.fraction;
      let target = 0;
      if (f > 0) {
        for (let i = 0; i < sections.length; i++) {
          target = i;
          if ((cum[i] + sizeOf(i)) / totalSize >= f) break;
        }
      }
      ensureWindow(target);
      const el = ensureRendered(target);
      const within =
        f > 0
          ? Math.max(
              0,
              Math.min(1, (f * totalSize - cum[target]) / sizeOf(target)),
            )
          : 0;
      requestAnimationFrame(() => {
        topUp();
        container.scrollTop = Math.max(
          0,
          contentTop(el) +
            within * el.offsetHeight -
            container.clientHeight / 2,
        );
        onScroll();
      });
    }

    this._teardown = () => {
      cancelled = true;
      disposers.forEach((fn) => fn());
      this.rendered = new Map();
      // free the blob resources of the loaded sections
      for (const index of loaded) {
        try {
          (sections[index] as { unload?: () => void } | undefined)?.unload?.();
        } catch {
          // ignore unload errors
        }
      }
      container.replaceChildren();
    };
  }

  // ── foliate engine: the paginator, one section at a time ──
  private setupFoliate() {
    const container = this.containerRef.current!;
    container.replaceChildren();

    const view = document.createElement("foliate-view");
    this.view = view;
    container.style.background = this.props.readingBackground;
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
    let docWindow: Window | null = null;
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

    const onRendererLoad = (e: Event) => {
      const win =
        (e as CustomEvent<{ doc?: Document }>).detail?.doc?.defaultView ?? null;
      docWindow?.removeEventListener("wheel", onWheel);
      docWindow?.removeEventListener("click", this.contentClickListener);
      docWindow = win;
      win?.addEventListener("wheel", onWheel, { passive: false });
      win?.addEventListener("click", this.contentClickListener);
    };
    // the view re-dispatches the renderer's `load` with {doc, index} and is
    // available before `open()` finishes (the renderer itself is not)
    view.addEventListener("load", onRendererLoad);

    void (async () => {
      try {
        await view.open(this.state.book);
        if (this._disposed) return;
        const renderer = view.renderer as
          | (HTMLElement & { setStyles?: (css: string) => void })
          | null;
        renderer?.setStyles?.(
          textScaleCss(this.props.textScale, this.props.lineHeight) +
            `\nhtml, body { background: ${this.props.readingBackground} !important; }`,
        );
        const hasSessionFraction = this.fraction > 0.001;
        const savedCfi =
          !hasSessionFraction ? this.props.savedPosition?.cfi : undefined;
        if (savedCfi) {
          await view.init({ lastLocation: savedCfi });
        } else {
          await view.init({ showTextStart: !hasSessionFraction });
        }
        // restore the reading position after an engine switch
        if (!this._disposed && hasSessionFraction) {
          await view.goToFraction(this.fraction);
        } else if (!this._disposed && this.props.savedPosition?.fraction) {
          await view.goToFraction(this.props.savedPosition.fraction);
        }
      } catch (e) {
        if (!this._disposed) this.fail("setupFoliate: " + String((e as Error)?.stack ?? e));
      }
    })();

    this._teardown = () => {
      clearTimeout(wheelResetTimer);
      docWindow?.removeEventListener("wheel", onWheel);
      view.removeEventListener("load", onRendererLoad);
      view.removeEventListener("relocate", onRelocateListener);
      view.remove();
      this.view = null;
    };
  }

  // keyboard and footer navigation
  go = (dir: -1 | 1) => {
    if (this.state.engine === "seamless") {
      const container = this.containerRef.current;
      container?.scrollBy({ top: dir * container.clientHeight * 0.9 });
    } else {
      void (dir === -1 ? this.view?.goLeft() : this.view?.goRight());
    }
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") this.go(-1);
    else if (e.key === "ArrowRight") this.go(1);
  };

  private contentClickListener = () => {
    if (this.props.controlsOpen) this.props.onToggleControls();
  };

  // TOC navigation, engine-aware
  goTo = (href: string) => {
    if (this.state.engine === "foliate") {
      void this.view?.goTo(href);
      return;
    }
    void (async () => {
      try {
        // map the TOC href to a section index via splitTOCHref (fast path),
        // falling back to resolveHref
        let index: number | null = null;
        let frag: string | null = null;
        try {
          const [id, f] = await this.bookObj.splitTOCHref(href);
          if (id != null) {
            index = this.secIdToIndex.get(String(id)) ?? null;
          }
          if (typeof f === "string") frag = f;
        } catch {
          // fall through to resolveHref
        }
        if (index == null) {
          const resolved = await this.bookObj.resolveHref(href);
          index = (resolved?.index as number | undefined) ?? null;
        }
        if (index == null) return;
        this.ensureWindow(index);
        const container = this.containerRef.current!;
        const wrapper = this.rendered.get(index);
        if (!wrapper) return;
        const containerRect = container.getBoundingClientRect();
        // the window is virtual: the target's offset within the flow is
        // zero-based, so its real top is the bottom of the rendered
        // predecessor (c-1 is always part of the window)
        const prev = wrapper.previousElementSibling as HTMLElement | null;
        let top =
          prev !== null
            ? this.contentTop(prev) + prev.offsetHeight
            : 0;
        if (frag != null) {
          const fragStr = String(frag);
          const target =
            wrapper.querySelector(
              `[id="${CSS.escape(`s${index}-${fragStr}`)}"]`,
            ) ??
            wrapper.querySelector(
              `[data-foliate-id="${CSS.escape(fragStr)}"]`,
            );
          if (target) {
            top =
              (target as HTMLElement).getBoundingClientRect().top -
              containerRect.top +
              container.scrollTop;
          }
        }
        // always instant: a smooth scroll fires scroll events mid-flight,
        // and every window rebuild on the way shifts the content under the
        // fixed scroll target, corrupting the landing position
        container.scrollTo({ top: Math.max(0, top) });
      } catch (err) {
        console.error(err);
      }
    })();
  };

  render() {
    const {
      session,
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
                <FaChevronLeft />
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
                <FaListUl />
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
              <FaGear />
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

        <div className={"reader" + (this.state.fixedLayout ? " fixed-full" : "")}>
          {tocOpen && (
            <aside className="toc-panel">
              <Menu>
                <Menu.List title="Contents">
                  {toc.map((item, i) => (
                    <Menu.List.Item
                      key={i}
                      style={{ paddingLeft: `${(item.depth + 1) * 12}px` }}
                      onClick={() => this.goTo(item.href)}
                    >
                      {item.label}
                    </Menu.List.Item>
                  ))}
                </Menu.List>
              </Menu>
            </aside>
          )}
          <div className="reader-container" ref={this.containerRef} />
        </div>

        {!this.state.fixedLayout && (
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

