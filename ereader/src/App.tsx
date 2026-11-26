import { useEffect, useRef, useState } from "preact/hooks";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { readFile, readDir, watchImmediate } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Button,
  Container,
  Heading,
  Menu,
  Navbar,
  Notification,
  Panel,
  Section,
} from "react-bulma-components";
import {
  PiArrowClockwise,
  PiArrowCounterClockwise,
  PiBookOpenText,
  PiCaretDoubleLeft,
  PiCaretDoubleRight,
  PiCaretLeft,
  PiColumns,
  PiFile,
  PiFilePdf,
  PiFolder,
  PiImage,
  PiMinus,
  PiPlus,
  PiRows,
} from "react-icons/pi";
import "foliate-js/view.js";
import {
  getFolder,
  getReadingPosition,
  getTextScale,
  getTocOpen,
  saveFolder,
  saveReadingPosition,
  saveTextScale,
  saveTocOpen,
  type ReadingPosition,
} from "./settings";
import "./App.scss";

type TocItem = { label: string; href: string; subitems: TocItem[] | null };
type FlatTocItem = TocItem & { depth: number };

type FlowMode = "scrolled" | "paginated";

interface LocationDetail {
  fraction?: number;
  cfi?: string;
  tocItem?: { label: string } | null;
  chapter?: string;
  sectionIndex?: number;
}

const EBOOK_EXTENSIONS = [
  "epub",
  "mobi",
  "azw3",
  "azw",
  "fb2",
  "fbz",
  "cbz",
  "pdf",
];

const extension = (name: string) =>
  name.split(".").pop()?.toLowerCase() ?? "";

const isEbook = (name: string) => EBOOK_EXTENSIONS.includes(extension(name));

const iconFor = (name: string, isDirectory?: boolean) => {
  if (isDirectory) return <PiFolder />;
  switch (extension(name)) {
    case "pdf":
      return <PiFilePdf />;
    case "cbz":
      return <PiImage />;
    case "epub":
    case "mobi":
    case "azw3":
    case "azw":
    case "fb2":
    case "fbz":
      return <PiBookOpenText />;
    default:
      return <PiFile />;
  }
};

const flattenToc = (items: TocItem[], depth = 0): FlatTocItem[] =>
  items.flatMap((item) => [
    { ...item, depth },
    ...flattenToc(item.subitems ?? [], depth + 1),
  ]);

const joinPath = (dir: string, name: string) =>
  `${dir.replace(/\/$/, "")}/${name}`;

// injected into the paginator's per-section styles: the same text scale
// and the same font family as the seamless (scroll) mode, where the book
// content inherits the app font (book styles are stripped there)
const textScaleCss = (scale: number) =>
  `html, body { ` +
  `font-family: Roboto, "Noto Sans", "Segoe UI", Arial, sans-serif !important; ` +
  `font-size: ${+(16 * scale).toFixed(2)}px !important; }`;

// ── screen 1: file browser ─────────────────────────────────────────────────

interface FileBrowserProps {
  folder: string | null;
  entries: { name: string; isDirectory?: boolean }[];
  loading: boolean;
  onPickFolder: () => void;
  onRefresh: () => void;
  onOpen: (name: string) => void;
}

function FileBrowser({
  folder,
  entries,
  loading,
  onPickFolder,
  onRefresh,
  onOpen,
}: FileBrowserProps) {
  return (
    <>
      <Navbar className="topbar">
        <Navbar.Brand>
          <Navbar.Item renderAs="div">
            <Button
              size="small"
              className="folder-btn"
              title="Выбрать папку"
              onClick={onPickFolder}
            >
              <PiFolder />
            </Button>
          </Navbar.Item>
          <Navbar.Item
            renderAs="div"
            className="folder-path"
            title={folder ?? ""}
          >
            {folder ?? "Папка не выбрана"}
          </Navbar.Item>
          <Navbar.Item renderAs="div">
            <Button
              size="small"
              className="refresh-btn"
              title="Обновить"
              disabled={!folder}
              onClick={onRefresh}
            >
              <PiArrowClockwise />
            </Button>
          </Navbar.Item>
          {loading && (
            <Navbar.Item renderAs="div" className="loading-note">
              Загрузка…
            </Navbar.Item>
          )}
        </Navbar.Brand>
      </Navbar>

      <main className="workspace">
        {folder ? (
          <Container>
            <Panel className="file-panel">
              {entries.map((entry) => (
                <Panel.Block
                  key={entry.name}
                  className="file-row"
                  onClick={() => onOpen(entry.name)}
                >
                  <Panel.Icon className="file-icon">
                    {iconFor(entry.name, entry.isDirectory)}
                  </Panel.Icon>
                  <span className="file-name">{entry.name}</span>
                </Panel.Block>
              ))}
              {entries.length === 0 && (
                <Panel.Block className="workspace-empty">
                  Папка пуста
                </Panel.Block>
              )}
            </Panel>
          </Container>
        ) : (
          <Section>
            <Container>
              <Heading size={4} className="has-text-centered">
                EReader
              </Heading>
              <p className="has-text-centered">
                Выберите папку с книгами на верхней панели.
                <br />
                Поддерживаются EPUB, MOBI, AZW3, FB2, CBZ и PDF.
              </p>
            </Container>
          </Section>
        )}
      </main>
    </>
  );
}

// ── screen 2: book reader ──────────────────────────────────────────────────

interface BookReaderProps {
  session: { name: string; data: Uint8Array };
  savedPosition: ReadingPosition | null;
  toc: FlatTocItem[];
  tocOpen: boolean;
  flowMode: FlowMode;
  textScale: number;
  progress: number;
  onToggleToc: () => void;
  onToggleFlow: () => void;
  onClose: () => void;
  onTextScale: (scale: number) => void;
  onLoaded: (toc: FlatTocItem[]) => void;
  onRelocate: (detail: LocationDetail) => void;
  onError: (message: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FoliateBook = any;

interface TocMapEntry {
  index: number;
  label: string;
  depth: number;
}

function BookReader({
  session,
  savedPosition,
  toc,
  tocOpen,
  flowMode,
  textScale,
  progress,
  onToggleToc,
  onToggleFlow,
  onClose,
  onTextScale,
  onLoaded,
  onRelocate,
  onError,
}: BookReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const bookRef = useRef<FoliateBook>(null);
  const renderedRef = useRef<Map<number, HTMLElement>>(new Map());
  const ensureWindowRef = useRef<(center: number) => void>(() => {});
  const contentTopRef = useRef<(el: HTMLElement) => number>(() => 0);
  const goToRef = useRef<(href: string) => void>(() => {});
  const secIdMapRef = useRef<Map<string, number>>(new Map());
  const tocMapRef = useRef<TocMapEntry[]>([]);
  const flowRef = useRef<HTMLElement | null>(null);
  const textScaleRef = useRef(textScale);
  textScaleRef.current = textScale;
  const fractionRef = useRef(0);
  const savedFractionRef = useRef(savedPosition?.fraction ?? 0);
  savedFractionRef.current = savedPosition?.fraction ?? 0;

  const [book, setBook] = useState<FoliateBook>(null);
  const [engine, setEngine] = useState<"seamless" | "foliate" | null>(null);

  const fail = (message: string) => {
    onError(message);
  };

  // parse the book once; choose the engine: fixed-layout books (PDF, CBZ)
  // always use the foliate paginator, reflowable ones use the seamless
  // scroller in scrolled mode and the paginator in paginated mode
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { makeBook } = await import("foliate-js/view.js");
        const parsed = await makeBook(
          new File([session.data as BlobPart], session.name),
        );
        if (cancelled) return;
        bookRef.current = parsed;
        setBook(parsed);
        onLoaded(flattenToc((parsed.toc ?? []) as TocItem[]));
      } catch (e) {
        if (!cancelled) fail(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!book) return;
    // MOBI/AZW3 may carry a `fixedLayout` EXTH flag (e.g. converted
    // fixed-layout EPUBs), but their sections render fine as flowing text;
    // ignore the flag for them so scrolled mode stays seamless
    const isMobiLike = !!book.mobi;
    const fixed =
      book.rendition?.layout === "pre-paginated" && !isMobiLike;
    setEngine(fixed || flowMode === "paginated" ? "foliate" : "seamless");
  }, [book, flowMode]);

  // resolve TOC hrefs to section indexes (used for the chapter label)
  useEffect(() => {
    if (!book) return;
    let cancelled = false;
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
      if (!cancelled) tocMapRef.current = map;
    })();
    return () => {
      cancelled = true;
    };
  }, [book]);  // ── seamless engine: a floating window of three sections (previous,
  // current, next) in one scroll container. The window slides as the user
  // scrolls across section boundaries; leaving sections are unloaded and
  // upcoming ones are rendered in the background ──
  useEffect(() => {
    if (engine !== "seamless" || !book) return;
    const container = containerRef.current!;
    container.replaceChildren();
    // the whole book flow lives in this wrapper; the text scale is applied
    // as font-size so the layout grows naturally and stays consistent with
    // scrollTop at any scale (CSS zoom splits the coordinate spaces)
    const flow = document.createElement("div");
    flow.className = "book-flow";
    flow.style.fontSize = `${16 * textScaleRef.current}px`;
    flowRef.current = flow;
    container.append(flow);
    let cancelled = false;
    const disposers: Array<() => void> = [];
    const loaded: number[] = [];
    const rendered = new Map<number, HTMLElement>();
    renderedRef.current = rendered;

    const sections: Array<{
      id?: unknown;
      size?: number;
      linear?: string;
      load?: () => Promise<string>;
      unload?: () => void;
    }> = book.sections ?? [];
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
    secIdMapRef.current = secIdToIndex;

    const estimateHeight = (i: number) =>
      Math.max(160, Math.round(sizeOf(i) / 5));

    // rect-based positions, consistent with scrollTop at any text scale
    const contentTop = (el: HTMLElement) => {
      const flow = flowRef.current;
      if (!flow) return 0;
      return el.getBoundingClientRect().top - flow.getBoundingClientRect().top;
    };
    contentTopRef.current = contentTop;
    ensureWindowRef.current = ensureWindow;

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
              el.textContent = `⚠ Не удалось загрузить раздел ${i + 1}`;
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
        el.textContent = `⚠ Пустой раздел ${i + 1}`;
      }
      // keep the viewport stable when a section fully above the view
      // changes size
      if (!cancelled && el.isConnected && wasAbove) {
        container.scrollTop += el.offsetHeight - oldHeight;
      }
      loaded.push(i);
    }

    let current = -1;

    function ensureWindow(center: number) {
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
      for (
        let i = clamped;
        i < sections.length && want.size < 4;
        i++
      ) {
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
    }

    // keep at least ~1.5 screens of content ahead of the viewport: needed
    // near the start and when sections are shorter than the viewport
    function topUp() {
      let last = -1;
      for (const i of rendered.keys()) {
        if (i > last) last = i;
      }
      if (last >= sections.length - 1) return;
      let space =
        container.scrollHeight - (container.scrollTop + container.clientHeight);
      while (
        space < container.clientHeight * 1.5 &&
        last < sections.length - 1
      ) {
        last += 1;
        space += ensureRendered(last).offsetHeight;
      }
    }

    function sectionAt(mid: number): number {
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
    }

    const onScroll = () => {
      const mid = container.scrollTop + container.clientHeight / 2;
      ensureWindow(sectionAt(mid));
      topUp();
      const i = current >= 0 ? current : 0;
      const el = rendered.get(i);
      const within =
        el && el.offsetHeight > 0
          ? Math.max(
              0,
              Math.min(1, (mid - contentTop(el)) / el.offsetHeight),
            )
          : 0;
      const fraction = (cum[i] + within * sizeOf(i)) / totalSize;
      fractionRef.current = fraction;
      const label = [...tocMapRef.current]
        .reverse()
        .find((entry) => entry.index <= i)?.label;
      onRelocate({ fraction, sectionIndex: i, chapter: label });
    };
    container.addEventListener("scroll", onScroll);
    disposers.push(() => container.removeEventListener("scroll", onScroll));

    const onClick = (e: MouseEvent) => {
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
        goToRef.current?.(dataHref);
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
    if (fractionRef.current <= 0.001 && savedFractionRef.current > 0) {
      fractionRef.current = savedFractionRef.current;
    }
    {
      const f = fractionRef.current;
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
          ? Math.max(0, Math.min(1, (f * totalSize - cum[target]) / sizeOf(target)))
          : 0;
      requestAnimationFrame(() => {
        topUp();
        container.scrollTop = Math.max(
          0,
          contentTop(el) + within * el.offsetHeight - container.clientHeight / 2,
        );
        onScroll();
      });
    }

    return () => {
      cancelled = true;
      disposers.forEach((fn) => fn());
      renderedRef.current = new Map();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, book]);

  // ── foliate engine: the paginator, one section at a time ──
  useEffect(() => {
    if (engine !== "foliate" || !book) return;
    const container = containerRef.current!;
    container.replaceChildren();

    const view = document.createElement("foliate-view");
    viewRef.current = view;
    container.append(view);

    const onRelocateListener = (e: Event) => {
      const detail = (e as CustomEvent<LocationDetail>).detail;
      if (typeof detail.fraction === "number") {
        fractionRef.current = detail.fraction;
      }
      onRelocate(detail);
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
      docWindow = win;
      win?.addEventListener("wheel", onWheel, { passive: false });
    };
    // the view re-dispatches the renderer's `load` with {doc, index} and is
    // available before `open()` finishes (the renderer itself is not)
    view.addEventListener("load", onRendererLoad);

    let cancelled = false;

    void (async () => {
      try {
        await view.open(book);
        if (cancelled) return;
        const renderer = view.renderer as
          | (HTMLElement & { setStyles?: (css: string) => void })
          | null;
        renderer?.setStyles?.(textScaleCss(textScaleRef.current));
        const hasSessionFraction = fractionRef.current > 0.001;
        const savedCfi = !hasSessionFraction ? savedPosition?.cfi : undefined;
        if (savedCfi) {
          await view.init({ lastLocation: savedCfi });
        } else {
          await view.init({ showTextStart: !hasSessionFraction });
        }
        // restore the reading position after an engine switch
        if (!cancelled && hasSessionFraction) {
          await view.goToFraction(fractionRef.current);
        } else if (!cancelled && savedPosition?.fraction) {
          await view.goToFraction(savedPosition.fraction);
        }
      } catch (e) {
        if (!cancelled) fail(String(e));
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(wheelResetTimer);
      docWindow?.removeEventListener("wheel", onWheel);
      view.removeEventListener("load", onRendererLoad);
      view.removeEventListener("relocate", onRelocateListener);
      view.remove();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, book]);

  // apply the text scale to the seamless flow, keeping the reading
  // position anchored near the top of the viewport
  useEffect(() => {
    const flow = flowRef.current;
    const container = containerRef.current;
    if (engine !== "seamless" || !flow || !container) return;
    const anchor =
      container.scrollHeight > 0
        ? (container.scrollTop + container.clientHeight * 0.3) /
          container.scrollHeight
        : 0;
    flow.style.fontSize = `${16 * textScale}px`;
    container.scrollTop = Math.max(
      0,
      anchor * container.scrollHeight - container.clientHeight * 0.3,
    );
  }, [textScale, engine]);

  // paginated mode: scale the book text via the paginator's style hook
  // (it re-applies the styles to every loaded section automatically)
  useEffect(() => {
    if (engine !== "foliate") return;
    const renderer = viewRef.current?.renderer as
      | (HTMLElement & { setStyles?: (css: string) => void })
      | null
      | undefined;
    renderer?.setStyles?.(textScaleCss(textScale));
  }, [textScale, engine]);

  // keyboard and footer navigation
  const go = (dir: -1 | 1) => {
    if (engine === "seamless") {
      const container = containerRef.current;
      container?.scrollBy({ top: dir * container.clientHeight * 0.9 });
    } else {
      void (dir === -1
        ? viewRef.current?.goLeft()
        : viewRef.current?.goRight());
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  // TOC navigation, engine-aware
  const goTo = (href: string) => {
    if (engine === "foliate") {
      void viewRef.current?.goTo(href);
      return;
    }
    void (async () => {
      try {
        // map the TOC href to a section index via splitTOCHref (fast path),
        // falling back to resolveHref
        let index: number | null = null;
        let frag: string | null = null;
        try {
          const [id, f] = await bookRef.current.splitTOCHref(href);
          if (id != null) {
            index = secIdMapRef.current.get(String(id)) ?? null;
          }
          if (typeof f === "string") frag = f;
        } catch {
          // fall through to resolveHref
        }
        if (index == null) {
          const resolved = await bookRef.current.resolveHref(href);
          index = (resolved?.index as number | undefined) ?? null;
        }
        if (index == null) return;
        ensureWindowRef.current(index);
        const container = containerRef.current!;
        const wrapper = renderedRef.current.get(index);
        if (!wrapper) return;
        const containerRect = container.getBoundingClientRect();
        // the window is virtual: the target's offset within the flow is
        // zero-based, so its real top is the bottom of the rendered
        // predecessor (c-1 is always part of the window)
        const prev = wrapper.previousElementSibling as HTMLElement | null;
        let top =
          prev !== null
            ? contentTopRef.current(prev) + prev.offsetHeight
            : 0;
        if (frag != null) {
          const fragStr = String(frag);
          const target =
            wrapper.querySelector(`[id="${CSS.escape(`s${index}-${fragStr}`)}"]`) ??
            wrapper.querySelector(`[data-foliate-id="${CSS.escape(fragStr)}"]`);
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

  goToRef.current = goTo;

  return (
    <>
      <Navbar className="topbar">
        <Navbar.Brand>
          <Navbar.Item renderAs="div">
            <Button
              size="small"
              className="back-btn"
              title="К файлам"
              onClick={onClose}
            >
              <PiCaretLeft />
            </Button>
          </Navbar.Item>
          <Navbar.Item renderAs="div">
            <Button
              size="small"
              color={tocOpen ? "primary" : undefined}
              className="toc-toggle"
              title={tocOpen ? "Скрыть оглавление" : "Показать оглавление"}
              onClick={onToggleToc}
              disabled={!toc.length}
            >
              Оглавление
            </Button>
          </Navbar.Item>
        </Navbar.Brand>
        <div className="book-title" title={session.name}>
          {session.name}
        </div>
        <Navbar.Menu>
          <Navbar.Container align="right">
            <Navbar.Item renderAs="div">
              <Button.Group size="small">
                <Button
                  title="Уменьшить текст"
                  onClick={() => onTextScale(Math.max(0.5, textScale / 1.1))}
                >
                  <PiMinus />
                </Button>
                <Button
                  title="Сбросить размер текста"
                  onClick={() => onTextScale(1)}
                >
                  <PiArrowCounterClockwise />
                </Button>
                <Button
                  title="Увеличить текст"
                  onClick={() => onTextScale(Math.min(3, textScale * 1.1))}
                >
                  <PiPlus />
                </Button>
              </Button.Group>
            </Navbar.Item>
            <Navbar.Item renderAs="div">
              <Button
                size="small"
                className="flow-btn"
                title={
                  flowMode === "scrolled"
                    ? "Страничный режим"
                    : "Режим скролла"
                }
                onClick={onToggleFlow}
              >
                {flowMode === "scrolled" ? <PiColumns /> : <PiRows />}
              </Button>
            </Navbar.Item>
          </Navbar.Container>
        </Navbar.Menu>
      </Navbar>

      <div className="reader">
        {tocOpen && (
          <aside className="toc-panel">
            <Menu>
              <Menu.List title="Оглавление">
                {toc.map((item, i) => (
                  <Menu.List.Item
                    key={i}
                    style={{ paddingLeft: `${(item.depth + 1) * 12}px` }}
                    onClick={() => goTo(item.href)}
                  >
                    {item.label}
                  </Menu.List.Item>
                ))}
              </Menu.List>
            </Menu>
          </aside>
        )}
        <div className="reader-container" ref={containerRef} />
      </div>

      <footer className="reader-footer">
        {engine === "foliate" && (
          <div className="reader-nav">
            <Button
              size="small"
              className="nav-btn"
              title="Предыдущая страница"
              onClick={() => go(-1)}
            >
              <PiCaretDoubleLeft />
            </Button>
            <Button
              size="small"
              className="nav-btn"
              title="Следующая страница"
              onClick={() => go(1)}
            >
              <PiCaretDoubleRight />
            </Button>
          </div>
        )}
        <span className="reader-percent">{progress}%</span>
      </footer>
    </>
  );
}

// ── app shell: switches between the two screens ────────────────────────────

function App() {
  const [folder, setFolder] = useState<string | null>(null);
  const [entries, setEntries] = useState<
    { name: string; isDirectory?: boolean }[]
  >([]);
  const [session, setSession] = useState<{
    name: string;
    data: Uint8Array;
  } | null>(null);
  const [toc, setToc] = useState<FlatTocItem[]>([]);
  const [tocOpen, setTocOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [flowMode, setFlowMode] = useState<FlowMode>("scrolled");
  const [textScale, setTextScale] = useState(1);
  const [savedPosition, setSavedPosition] = useState<ReadingPosition | null>(
    null,
  );
  const positionRef = useRef<ReadingPosition>({});
  const positionKeyRef = useRef<string | null>(null);
  const positionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadFolder(path: string) {
    try {
      const list = await readDir(path);
      const sorted = [...list].sort(
        (a, b) =>
          Number(!!b.isDirectory) - Number(!!a.isDirectory) ||
          a.name.localeCompare(b.name),
      );
      setEntries(sorted);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }

  async function selectFolder(path: string) {
    setError("");
    if (await loadFolder(path)) {
      setFolder(path);
      await saveFolder(path);
    }
  }

  async function pickFolder() {
    setError("");
    try {
      const path = await openDialog({ directory: true, multiple: false });
      if (typeof path === "string") await selectFolder(path);
    } catch (e) {
      setError(String(e));
    }
  }

  async function openEntry(name: string) {
    if (!folder || !isEbook(name)) return;
    setLoading(true);
    setError("");
    try {
      const key = joinPath(folder, name);
      const position = await getReadingPosition(key);
      positionRef.current = position ?? {};
      positionKeyRef.current = key;
      setSavedPosition(position ?? null);
      const data = await readFile(key);
      setSession({ name, data });
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  function closeBook() {
    if (positionKeyRef.current) {
      void saveReadingPosition(positionKeyRef.current, positionRef.current);
    }
    positionKeyRef.current = null;
    setSession(null);
    setToc([]);
    setProgress(0);
  }

  // restore settings from the previous session
  useEffect(() => {
    void getFolder().then((path) => {
      if (path) void selectFolder(path);
    });
    void getTextScale().then((scale) => {
      if (scale && scale >= 0.5 && scale <= 3) setTextScale(scale);
    });
    void getTocOpen().then((open) => {
      if (open != null) setTocOpen(open);
    });
  }, []);

  // watch the current folder so new/removed files show up on their own
  useEffect(() => {
    if (!folder) return;
    let unwatch: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const debouncedReload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void loadFolder(folder), 300);
    };

    watchImmediate(folder, debouncedReload)
      .then((stop) => {
        unwatch = stop;
      })
      .catch((e) => console.error("folder watch failed", e));

    return () => {
      clearTimeout(timer);
      unwatch?.();
    };
  }, [folder]);

  return (
    <div className="app">
      {error && (
        <Notification color="danger" className="app-error">
          {error}
        </Notification>
      )}

      {session ? (
        <BookReader
          session={session}
          savedPosition={savedPosition}
          toc={toc}
          tocOpen={tocOpen}
          flowMode={flowMode}
          textScale={textScale}
          progress={progress}
          onToggleToc={() => {
            setTocOpen(!tocOpen);
            void saveTocOpen(!tocOpen);
          }}
          onToggleFlow={() =>
            setFlowMode(flowMode === "scrolled" ? "paginated" : "scrolled")
          }
          onClose={closeBook}
          onTextScale={(scale) => {
            setTextScale(scale);
            void saveTextScale(scale);
          }}
          onLoaded={(tocItems) => {
            setToc(tocItems);
          }}
          onRelocate={(detail) => {
            setProgress(Math.round((detail.fraction ?? 0) * 100));
            positionRef.current = {
              cfi: detail.cfi ?? positionRef.current.cfi,
              fraction: detail.fraction ?? positionRef.current.fraction,
            };
            clearTimeout(positionSaveTimerRef.current);
            positionSaveTimerRef.current = setTimeout(() => {
              if (positionKeyRef.current) {
                void saveReadingPosition(
                  positionKeyRef.current,
                  positionRef.current,
                );
              }
            }, 1500);
          }}
          onError={(message) => setError(message)}
        />
      ) : (
        <FileBrowser
          folder={folder}
          entries={entries}
          loading={loading}
          onPickFolder={() => void pickFolder()}
          onRefresh={() => folder && void selectFolder(folder)}
          onOpen={(name) => void openEntry(name)}
        />
      )}
    </div>
  );
}

export default App;
