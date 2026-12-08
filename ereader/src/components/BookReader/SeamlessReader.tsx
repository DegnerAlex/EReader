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

// Seamless engine: the whole book is one scroll container. Sections are
// loaded around the viewport, appended below or prepended above with exact
// scrollTop compensation; far-above sections are pruned with an exact
// subtraction. No height estimates, no placeholders.

import { Component, createRef } from "preact/compat";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { TocItem } from "../books";
import { flattenToc } from "../books";
import type { ReadingPosition } from "../../settings";
import type {
  FoliateBook,
  LocationDetail,
  ReaderEngineHandle,
} from "../BookReader";
import type { BookSection } from "./section-dom";
import type { SelectionInfo } from "./llm";
import {
    attachLongPress,
    selectRange,
    selectSentenceAt,
    selectionInfo,
} from "./sentence";
import { resolveBackground } from "./background";
import { buildSectionEl } from "./section-dom";
import { createFlowMetrics, sectionAt } from "./flow-metrics";

export interface SeamlessReaderProps {
  book: FoliateBook;
  savedPosition: ReadingPosition | null;
  // fraction carried over when switching engines mid-read
  initialFraction: number;
  textScale: number;
  lineHeight: number;
  readingBackground: string;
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

interface TocMapEntry {
  index: number;
  label: string;
  depth: number;
}

export class SeamlessReader
  extends Component<SeamlessReaderProps>
  implements ReaderEngineHandle
{
  private containerRef = createRef<HTMLDivElement>();
  private flow: HTMLElement | null = null;
  private rendered = new Map<number, HTMLElement>();
  // contiguous filled range [first..last] of the seamless flow
  private range = { first: -1, last: -1 };
  private secIdToIndex = new Map<string, number>();
  private tocMap: TocMapEntry[] = [];
  private fraction = 0;
  private jumpAction: ((index: number, frag: string | null) => void) | null =
    null;
  private cleanup: (() => void) | null = null;
  private destroyed = false;
  private generation = 0;

  componentDidMount() {
    this.fraction = this.props.initialFraction;
    this.mount();
  }

  componentWillUnmount() {
    this.destroyed = true;
    this.generation += 1;
    this.cleanup?.();
    this.cleanup = null;
    this.jumpAction = null;
  }

  componentDidUpdate(prev: SeamlessReaderProps) {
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
    const generation = ++this.generation;
    const isCancelled = () =>
      this.destroyed || generation !== this.generation;

    const sections: BookSection[] = this.props.book?.sections ?? [];
    const metrics = createFlowMetrics(sections);
    this.rendered.clear();
    this.range = { first: -1, last: -1 };
    this.secIdToIndex.clear();
    sections.forEach((section: BookSection, index: number) => {
      if (section?.id != null) this.secIdToIndex.set(String(section.id), index);
    });
    this.buildTocMap(generation);

    container.replaceChildren();
    // the whole book flow lives in this wrapper; the text scale is applied
    // as font-size so the layout grows naturally and stays consistent with
    // scrollTop at any scale (CSS zoom splits the coordinate spaces)
    const flow = document.createElement("div");
    flow.className = "book-flow";
    flow.style.fontSize = `${16 * this.props.textScale}px`;
    flow.style.lineHeight = String(this.props.lineHeight);
    // the preset may be a theme token; resolve it to a concrete color
    // (the tokens do not cross into the paginator's iframes)
    const background = resolveBackground(this.props.readingBackground);
    flow.style.background = background;
    this.flow = flow;
    // paint the container too: the preset must cover the whole reading
    // area from the very first render, not only after a control change
    container.style.background = background;
    container.append(flow);

    const disposers: Array<() => void> = [];
    const loaded: number[] = [];
    const rendered = this.rendered;

    // ── the windowing machine: state map ───────────────────────────────
    // Everything below shares the mount-scoped variables declared here and
    // between the phases; the per-variable map:
    //   loaded         indexes whose DOM+blob resources are held
    //   fillChain      serializes section loads (momentum never stalls)
    //   pending        in-flight section loads, deduplicated by index
    //   fillEpoch      bumped on every reset (TOC jump, teardown): stale
    //                  loads must not insert into the rebuilt DOM
    //   lastSelfWrite  time of our own scrollTop writes (suppresses the
    //                  re-entrant scroll handling)
    //   lastScrollTop / lastDirection  gesture direction for maintain()

    // release the resources of a section that left the DOM (pruned above
    // or unmounted): foliate keeps the blob URL and the referenced
    // resources alive until unload() is called
    const releaseSectionResources = (index: number) => {
      try {
        sections[index]?.unload?.();
      } catch {
        // ignore unload errors
      }
    };
    // same, but also drops the section from the loaded list
    const releaseSection = (index: number) => {
      const at = loaded.indexOf(index);
      if (at < 0) return;
      loaded.splice(at, 1);
      releaseSectionResources(index);
    };

    // rect-based positions, consistent with scrollTop at any text scale
    const contentTop = (el: HTMLElement) =>
      el.getBoundingClientRect().top - flow.getBoundingClientRect().top;

    // ── contiguous flow: the rendered range [first..last] is always
    // fully filled and contiguous — no estimates, no gaps, no eviction
    // during reading. Sections are only appended below (shifts nothing)
    // or prepended above (one exact scrollTop adjustment). Far-above
    // sections are pruned with an exact subtraction.
    let fillChain: Promise<void> = Promise.resolve();
    // a section that is currently being loaded: the promise is shared, so a
    // second request for the same section waits for the first one instead of
    // starting a duplicate load
    const pending = new Map<number, Promise<HTMLElement | null>>();
    // bumped on every reset (TOC jump): loads started before the reset must
    // not insert their section into the freshly rebuilt DOM
    let fillEpoch = 0;
    // our own scrollTop writes fire scroll events; re-entering the
    // scroll logic on them desynced the window
    let lastSelfWrite = 0;
    const noteSelfWrite = () => {
      lastSelfWrite = performance.now();
    };

    const buildSection = (index: number) =>
      buildSectionEl(sections[index], index, isCancelled);

    // queue a section for fill; resolves with the inserted element. The
    // DOM position is decided at completion time: a section queued while
    // scrolling down may be needed above the viewport when scrolling back
    // up, and a mode baked in at queue time would insert it in the wrong
    // place and break the scroll
    const ensureSection = (index: number): Promise<HTMLElement | null> => {
      const existing = rendered.get(index);
      if (existing) return Promise.resolve(existing);
      if (index < 0 || index >= sections.length) {
        return Promise.resolve(null);
      }
      const already = pending.get(index);
      if (already) return already;
      const epoch = fillEpoch;
      // the resolver is captured, not looked up by index later: a jump
      // clears the pending map, and a stale load must not resolve the
      // promise of the request that replaced it
      let resolveIt: (el: HTMLElement | null) => void = () => {};
      const promise = new Promise<HTMLElement | null>((resolve) => {
        resolveIt = resolve;
      });
      pending.set(index, promise);
      fillChain = fillChain
        .then(() => (isCancelled() ? null : buildSection(index)))
        .then((el) => {
          if (pending.get(index) === promise) pending.delete(index);
          if (isCancelled() || epoch !== fillEpoch) {
            // the section was loaded but must not be inserted (the DOM was
            // reset in the meantime): release its resources again
            if (el) releaseSectionResources(index);
            resolveIt(null);
            return;
          }
          if (!el) {
            resolveIt(null);
            return;
          }
          if (rendered.has(index)) {
            // loaded twice: release the duplicate reference
            releaseSectionResources(index);
            resolveIt(rendered.get(index) as HTMLElement);
            return;
          }
          // DOM position: right before the next higher rendered section
          let next: [number, HTMLElement] | undefined;
          for (const [j, other] of rendered) {
            if (j > index && (next === undefined || j < next[0])) {
              next = [j, other];
            }
          }
          // content inserted above the viewport top edge shifts everything
          // visible down: compensate by the exact inserted height. Compare
          // the *pre-insertion* top of the next section: after insertion it
          // already includes the new height, which hides the shift whenever
          // the viewport sits less than one section-height into `next`.
          const nextTop = next ? contentTop(next[1]) : null;
          if (next) flow.insertBefore(el, next[1]);
          else flow.append(el);
          rendered.set(index, el);
          loaded.push(index);
          if (this.range.first < 0 || index < this.range.first) {
            this.range.first = index;
          }
          if (index > this.range.last) this.range.last = index;
          if (nextTop != null && nextTop <= container.scrollTop) {
            container.scrollTop += el.offsetHeight;
            noteSelfWrite();
          }
          resolveIt(el);
        })
        .catch((e) => {
          console.error(`seamless: section ${index} failed`, e);
          if (pending.get(index) === promise) pending.delete(index);
          resolveIt(null);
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
          if (isCancelled() || !el) return;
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
          if (isCancelled() || !el) return;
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
        // capture before removing: the browser clamps scrollTop to the new
        // maximum as soon as a large section above disappears, and
        // subtracting from the clamped value underflows to 0 — which dumped
        // the reader back to the start of the book
        const st = container.scrollTop;
        const pruned = this.range.first;
        el.remove();
        rendered.delete(pruned);
        this.range.first += 1;
        container.scrollTop = Math.max(0, st - h);
        noteSelfWrite();
        // release the blob resources of the pruned section: the DOM window
        // is bounded, but the loader cache was not, so every visited
        // section stayed in memory for the whole session
        releaseSection(pruned);
      }
    };

    // progress / current-section readout; safe to call from any path
    const updateProgress = () => {
      const mid = container.scrollTop + container.clientHeight / 2;
      const index = sectionAt(rendered, contentTop, mid, this.range.first);
      const el = rendered.get(index);
      const within =
        el && el.offsetHeight > 0
          ? Math.max(0, Math.min(1, (mid - contentTop(el)) / el.offsetHeight))
          : 0;
      const fraction = metrics.fractionOf(index, within);
      this.fraction = fraction;
      const label = [...this.tocMap]
        .reverse()
        .find((entry) => entry.index <= index)?.label;
      this.props.onRelocate({ fraction, sectionIndex: index, chapter: label });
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

    this.wireContentEvents(container, disposers);

    // ── the windowing machine below is intentionally one mount-scoped
    // closure context: fillChain / pending / fillEpoch / lastSelfWrite /
    // lastScrollTop are per-mount state shared by the fill, maintain and
    // restore paths. Do not split it into instance fields lightly — see
    // the exact-shift notes in each function. ────────────────────────────

    // initial window and position restore (after an engine switch or
    // opening a book with a previously saved position)
    if (this.fraction <= 0.001 && (this.props.savedPosition?.fraction ?? 0) > 0) {
      this.fraction = this.props.savedPosition!.fraction!;
    }
    {
      const f = this.fraction;
      const { index: target, within } = metrics.locate(f);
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
      void seed().then(() => {
        if (isCancelled()) return null;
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
    this.jumpAction = (index: number, frag: string | null) => {
      this.rendered.clear();
      this.range = { first: -1, last: -1 };
      // invalidate the loads that are still running: they must not insert
      // their section into the rebuilt DOM, and their promises must not
      // resolve the request that replaces them
      fillEpoch += 1;
      pending.clear();
      // the sections that were rendered are gone from the DOM now
      for (const loadedIndex of [...loaded]) releaseSection(loadedIndex);
      // clear the flow itself: the sections are its children, so
      // replaceChildren(flow) on the container would keep them
      flow.replaceChildren();
      void ensureSection(index)
        .then((wrapper) => {
          if (!wrapper || isCancelled()) return null;
          if (index + 1 < sections.length) {
            return ensureSection(index + 1);
          }
          return wrapper;
        })
        .then(() => {
          if (isCancelled()) return;
          const wrapper = this.rendered.get(index);
          if (!wrapper) return;
          let top = contentTop(wrapper);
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

    this.cleanup = () => {
      disposers.forEach((fn) => fn());
      this.rendered = new Map();
      // invalidate the running loads: they must not insert into the DOM
      // that is about to go away (their promises resolve with null)
      fillEpoch += 1;
      pending.clear();
      // free the blob resources of the loaded sections
      for (const index of [...loaded]) releaseSection(index);
      container.replaceChildren();
    };
  }

  // ── content events: sentence pick on click / long-press, selection
  // reporting, internal links, the context menu. Self-contained on purpose:
  // it talks only to the container, the disposers and the props — the
  // windowing machine in mount() stays untouched. ────────────────────────
  private wireContentEvents(
    container: HTMLElement,
    disposers: Array<() => void>,
  ) {
    // click on a word (collapsed selection, no link) selects the sentence
    // that contains it and pops the AI menu; with the menu already open a
    // plain click only dismisses it
    const selectSentenceFromClick = (e: MouseEvent) => {
      if (this.props.selectionMenuOpen || this.props.overlayOpen) return;
      if (selectSentenceAt(document, e.clientX, e.clientY)) {
        reportSelection();
      }
    };

    const onClick = (e: MouseEvent) => {
      this.props.onContentClick();
      const link = (e.target as Element).closest("a");
      if (!link) {
        selectSentenceFromClick(e);
        return;
      }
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
        // the ids are namespaced per section (`s<index>-<id>`); fb2 marks
        // its anchors with `data-foliate-id` instead, which stays raw
        const raw = link.getAttribute("data-frag");
        const target =
          container.querySelector(`[id="${CSS.escape(href.slice(1))}"]`) ??
          (raw
            ? container.querySelector(
                `[data-foliate-id="${CSS.escape(raw)}"]`,
              )
            : null);
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    container.addEventListener("click", onClick);
    disposers.push(() => container.removeEventListener("click", onClick));

    // ── text selection → floating AI menu ──────────────────────────────
    // reported on gesture end (pointer/keyboard), not on every
    // selectionchange while the drag is still moving
    const reportSelection = () => {
      this.props.onSelection?.(selectionInfo(document, {bounds: container}));
    };
    // long-press on a word → sentence under the press point
    disposers.push(
      attachLongPress(container, () => document, (sentence) => {
        if (this.props.selectionMenuOpen) return;
        selectRange(document, sentence.range);
        reportSelection();
      }),
    );

    // the embedded WebKitGTK pops its native context menu on right-click;
    // the AI menu replaces it inside the reading area
    const onContextMenu = (e: Event) => e.preventDefault();
    container.addEventListener("pointerup", reportSelection);
    container.addEventListener("keyup", reportSelection);
    container.addEventListener("contextmenu", onContextMenu);
    disposers.push(() => {
      container.removeEventListener("pointerup", reportSelection);
      container.removeEventListener("keyup", reportSelection);
      container.removeEventListener("contextmenu", onContextMenu);
    });

    // Android edits the selection through the native drag handles, which
    // never produce a pointerup on this container — the only way to see the
    // edited selection is the document's selectionchange event. Debounced:
    // while the handles move it fires continuously.
    let selChangeTimer: ReturnType<typeof setTimeout> | undefined;
    const onSelectionChange = () => {
      clearTimeout(selChangeTimer);
      selChangeTimer = setTimeout(reportSelection, 250);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    disposers.push(() => {
      document.removeEventListener("selectionchange", onSelectionChange);
      clearTimeout(selChangeTimer);
    });
  }

  private buildTocMap(generation: number) {
    const book = this.props.book;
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
      if (!this.destroyed && generation === this.generation) {
        this.tocMap = map;
      }
    })();
  }

  private applyTypography() {
    const scale = this.props.textScale;
    const lineHeight = this.props.lineHeight;
    const background = resolveBackground(this.props.readingBackground);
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
  }

  // keyboard and footer navigation
  go = (dir: -1 | 1) => {
    const container = this.containerRef.current;
    container?.scrollBy({ top: dir * container.clientHeight * 0.9 });
  };

  // TOC / bookmark / internal-link navigation
  goTo = (href: string) => {
    void (async () => {
      try {
        // map the href to a section index via splitTOCHref (fast path),
        // falling back to resolveHref
        let index: number | null = null;
        let frag: string | null = null;
        try {
          const [id, f] = await this.props.book.splitTOCHref(href);
          if (id != null) {
            index = this.secIdToIndex.get(String(id)) ?? null;
          }
          if (typeof f === "string") frag = f;
        } catch {
          // fall through to resolveHref
        }
        if (index == null) {
          const resolved = await this.props.book.resolveHref(href);
          index = (resolved?.index as number | undefined) ?? null;
          // resolveHref returns an anchor function, not the raw fragment:
          // recover it from the href itself so the target can be scrolled to
          if (index != null && frag == null) {
            const hash = href.indexOf("#");
            if (hash >= 0 && hash < href.length - 1) frag = href.slice(hash + 1);
          }
        }
        if (index == null) return;
        this.jumpAction?.(index, frag);
      } catch (err) {
        console.error(err);
      }
    })();
  };

  render() {
    return <div className="reader-container" ref={this.containerRef} />;
  }
}
