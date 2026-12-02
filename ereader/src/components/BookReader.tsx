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
import { isMobile } from "../storage";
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
  // contiguous filled range [first..last] of the seamless flow
  range = { first: -1, last: -1 };
  secIdToIndex = new Map<string, number>();
  tocMap: TocMapEntry[] = [];
  fraction = 0;

  // late-bound engine internals, used by TOC navigation
  ensureWindow: (center: number) => void = () => {};
  jumpSeamless: (index: number, frag: string | null) => void = () => {};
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
    // mobile only: the panel preset follows the tinted token so the
    // reading area matches the Android system bars
    const name =
      isMobile() && match[1] === "--md-surface-container"
        ? "--md-tinted-panel"
        : match[1];
    return getComputedStyle(document.documentElement)
      .getPropertyValue(name)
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
      load?: (this: { id?: unknown }) => Promise<string>;
      unload?: () => void;
    }> = this.state.book?.sections ?? [];
    const totalSize: number =
      sections.reduce((acc: number, s) => acc + (s?.size ?? 1), 0) || 1;
    const cum: number[] = [];
    let acc = 0;
    for (const s of sections) {
      cum.push(acc);
      acc += s?.size ?? 1;
    }
    const sizeOf = (i: number) => sections[i]?.size ?? 1;

    sections.forEach((section: { id?: unknown }, index: number) => {
      if (section?.id != null) this.secIdToIndex.set(String(section.id), index);
    });

    // rect-based positions, consistent with scrollTop at any text scale
    const contentTop = (el: HTMLElement) => {
      const flowEl = this.flow;
      if (!flowEl) return 0;
      return (
        el.getBoundingClientRect().top - flowEl.getBoundingClientRect().top
      );
    };
    this.contentTop = contentTop;

    // ── contiguous flow: the rendered range [first..last] is always
    // fully filled and contiguous — no estimates, no gaps, no eviction
    // during reading. Sections are only appended below (shifts nothing)
    // or prepended above (one exact scrollTop adjustment). Far-above
    // sections are pruned with an exact subtraction.
    let fillChain: Promise<void> = Promise.resolve();
    const queued = new Set<number>();
    const insertResolvers = new Map<number, (el: HTMLElement | null) => void>();
    // our own scrollTop writes fire scroll events; re-entering the
    // scroll logic on them desynced the window
    let lastSelfWrite = 0;
    const noteSelfWrite = () => {
      lastSelfWrite = performance.now();
    };
    this.range = { first: -1, last: -1 };

    const buildSectionEl = async (i: number): Promise<HTMLElement | null> => {
      const section = sections[i];
      const load = section?.load;
      if (!load) return null;
      // section.load() returns a document URL with all resources
      // (css, images) rewritten to blob URLs
      const url = await load.call(section);
      if (cancelled) return null;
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
      if (cancelled) return null;
      const el = document.createElement("div");
      el.className = "seamless-section";
      el.dataset.index = String(i);
      const fragment = document.createDocumentFragment();
      fragment.append(...Array.from(doc.body.childNodes));
      el.replaceChildren(fragment);
      if (!el.childNodes.length) {
        el.textContent = `⚠ Empty section ${i + 1}`;
      }
      return el;
    };

    // queue a section for fill; resolves with the inserted element. The
    // DOM position is decided at completion time: a section queued while
    // scrolling down may be needed above the viewport when scrolling back
    // up, and a mode baked in at queue time would insert it in the wrong
    // place and break the scroll
    const ensureSection = (i: number): Promise<HTMLElement | null> => {
      const existing = rendered.get(i);
      if (existing) return Promise.resolve(existing);
      if (i < 0 || i >= sections.length || queued.has(i)) {
        return Promise.resolve(null);
      }
      queued.add(i);
      const promise = new Promise<HTMLElement | null>((resolve) => {
        insertResolvers.set(i, resolve);
      });
      fillChain = fillChain
        .then(() => (cancelled ? null : buildSectionEl(i)))
        .then((el) => {
          if (cancelled || !el) {
            insertResolvers.get(i)?.(null);
            insertResolvers.delete(i);
            queued.delete(i);
            return;
          }
          if (rendered.has(i)) {
            insertResolvers.get(i)?.(rendered.get(i) as HTMLElement);
            insertResolvers.delete(i);
            queued.delete(i);
            return;
          }
          // DOM position: right before the next higher rendered section
          let next: [number, HTMLElement] | undefined;
          for (const [j, other] of rendered) {
            if (j > i && (next === undefined || j < next[0])) next = [j, other];
          }
          if (next) flow.insertBefore(el, next[1]);
          else flow.append(el);
          rendered.set(i, el);
          queued.delete(i);
          loaded.push(i);
          if (this.range.first < 0 || i < this.range.first) {
            this.range.first = i;
          }
          if (i > this.range.last) this.range.last = i;
          // content inserted above the viewport top edge shifts everything
          // visible down: compensate by the exact inserted height
          if (next && contentTop(next[1]) <= container.scrollTop) {
            container.scrollTop += el.offsetHeight;
            noteSelfWrite();
          }
          insertResolvers.get(i)?.(el);
          insertResolvers.delete(i);
        })
        .catch((e) => {
          console.error(`seamless: section ${i} failed`, e);
          insertResolvers.get(i)?.(null);
          insertResolvers.delete(i);
          queued.delete(i);
        });
      return promise;
    };

    // keep ~1.2 screens of content ahead / a third of a screen behind;
    // chained so momentum and the top-of-flow walks never stall
    const extendForward = (depth = 0) => {
      if (
        this.range.last >= 0 &&
        this.range.last < sections.length - 1 &&
        container.scrollHeight -
          (container.scrollTop + container.clientHeight) <
          container.clientHeight * 1.2 &&
        depth < 40
      ) {
        void ensureSection(this.range.last + 1).then((el) => {
          if (cancelled || !el) return;
          extendForward(depth + 1);
        });
      }
    };
    const extendBackward = (depth = 0) => {
      if (
        this.range.first > 0 &&
        container.scrollTop < container.clientHeight * 0.4 &&
        depth < 60
      ) {
        void ensureSection(this.range.first - 1).then((el) => {
          if (cancelled || !el) return;
          extendBackward(depth + 1);
        });
      }
    };
    // drop sections far above the viewport; the subtraction is exact
    const pruneTop = () => {
      while (this.range.first < this.range.last) {
        const el = rendered.get(this.range.first);
        const nextEl = rendered.get(this.range.first + 1);
        if (!el || !nextEl) break;
        if (contentTop(nextEl) > container.scrollTop - container.clientHeight * 3) {
          break;
        }
        const h = el.offsetHeight;
        el.remove();
        rendered.delete(this.range.first);
        this.range.first += 1;
        container.scrollTop -= h;
        noteSelfWrite();
      }
    };

    const sectionAt = (mid: number): number => {
      const entries = [...rendered].sort(
        ([, a], [, b]) => contentTop(a) - contentTop(b),
      );
      let best = this.range.first >= 0 ? this.range.first : 0;
      for (const [i, el] of entries) {
        if (contentTop(el) <= mid) best = i;
      }
      return best;
    };

    // progress / current-section readout; safe to call from any path
    const updateProgress = () => {
      const mid = container.scrollTop + container.clientHeight / 2;
      const i = sectionAt(mid);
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

    // backward extension and pruning write scrollTop; doing that while a
    // touch gesture is active cancels its momentum on mobile. Run them on
    // a timer that is independent of scroll events (a continuous gesture
    // never lets a debounced scroll-handler fire) and only when the user
    // is actually moving toward the edge
    let lastScrollTop = 0;
    let lastDirection: -1 | 0 | 1 = 0;
    const maintain = () => {
      if (performance.now() - lastSelfWrite < 200) return;
      const st = container.scrollTop;
      if (lastDirection <= 0 && st < container.clientHeight * 0.6) {
        extendBackward();
      }
      if (this.range.last < sections.length - 1) {
        const space =
          container.scrollHeight - (st + container.clientHeight);
        if (space < container.clientHeight * 1.2) {
          extendForward();
        }
      }
      pruneTop();
      lastScrollTop = st;
    };
    const maintenanceTimer = setInterval(maintain, 300);
    disposers.push(() => clearInterval(maintenanceTimer));

    const onScroll = () => {
      const st = container.scrollTop;
      if (st > lastScrollTop + 1) lastDirection = 1;
      else if (st < lastScrollTop - 1) lastDirection = -1;
      lastScrollTop = st;
      if (performance.now() - lastSelfWrite < 150) {
        noteSelfWrite();
        updateProgress();
        return;
      }
      // appending below never shifts the visible content: safe mid-gesture
      if (this.range.last < sections.length - 1) {
        const space =
          container.scrollHeight - (st + container.clientHeight);
        if (space < container.clientHeight * 1.2) {
          extendForward();
        }
      }
      updateProgress();
    };
    container.addEventListener("scroll", onScroll);
    disposers.push(() => container.removeEventListener("scroll", onScroll));

    // the embedded WebKitGTK does not scroll inner containers on touchpad
    // wheel deltas; translate them into explicit scrollTop updates (the
    // programmatic path works everywhere)
    const onWheelManual = (e: WheelEvent) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      if (dy === 0) return;
      container.scrollTop += dy;
      noteSelfWrite();
      // drive the windowing from the wheel as well: the scroll listener
      // is suppressed right after our own writes, and at the very top no
      // scroll event fires at all
      extendForward();
      extendBackward();
      pruneTop();
      updateProgress();
    };
    container.addEventListener("wheel", onWheelManual, { passive: false });
    disposers.push(() =>
      container.removeEventListener("wheel", onWheelManual),
    );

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
      const within =
        f > 0
          ? Math.max(
              0,
              Math.min(1, (f * totalSize - cum[target]) / sizeOf(target)),
            )
          : 0;
      // seed the contiguous range around the target: appends in ascending
      // order on an empty flow produce the correct DOM order with zero
      // scrollTop shifts, so the position step below is never skipped
      const seed = (): Promise<unknown> => {
        let chain: Promise<unknown> = Promise.resolve();
        if (target > 0) {
          chain = chain.then(() => ensureSection(target - 1));
        }
        chain = chain.then(() => ensureSection(target));
        if (target + 1 < sections.length) {
          chain = chain.then(() => ensureSection(target + 1));
        }
        return chain;
      };
      void seed()
        .then(() => {
          if (cancelled) return null;
          extendForward();
          const el = rendered.get(target);
          if (!el) return null;
          // position once, unless the user already started scrolling
          if (container.scrollTop !== 0 && f > 0) return null;
          container.scrollTop = Math.max(
            0,
            contentTop(el) +
              within * el.offsetHeight -
              container.clientHeight * 0.3,
          );
          noteSelfWrite();
          onScroll();
          return el;
        });
    }

    // TOC / internal-link jump: reset the contiguous range around the
    // target — a far jump would otherwise fill every section in between
    this.jumpSeamless = (index: number, frag: string | null) => {
      this.rendered.clear();
      this.range = { first: -1, last: -1 };
      queued.clear();
      container.replaceChildren(flow);
      void ensureSection(index)
        .then((wrapper) => {
          if (!wrapper || cancelled) return null;
          if (index + 1 < sections.length) {
            return ensureSection(index + 1);
          }
          return wrapper;
        })
        .then(() => {
          if (cancelled) return;
          const wrapper = this.rendered.get(index);
          if (!wrapper) return;
          let top = this.contentTop(wrapper);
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
                container.getBoundingClientRect().top +
                container.scrollTop;
            }
          }
          // always instant: a smooth scroll fires scroll events
          // mid-flight and corrupts the landing position
          container.scrollTo({ top: Math.max(0, top) });
          noteSelfWrite();
          onScroll();
        });
    };

    this._teardown = () => {
      cancelled = true;
      disposers.forEach((fn) => fn());
      this.rendered = new Map();
      queued.clear();
      for (const resolve of insertResolvers.values()) resolve(null);
      insertResolvers.clear();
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
    if (e.key === "Escape") {
      e.preventDefault();
      this.props.onClose();
    } else if (e.key === "ArrowLeft") this.go(-1);
    else if (e.key === "ArrowRight") this.go(1);
  };

  private contentClickListener = () => {
    if (this.props.controlsOpen) this.props.onToggleControls();
    // a click anywhere in the content (outside the panel itself) closes
    // the floating table of contents
    if (this.props.tocOpen) this.props.onToggleToc();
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
        this.jumpSeamless(index, frag);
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
                <Menu.List>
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

