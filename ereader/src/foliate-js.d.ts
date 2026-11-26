interface FoliateView extends HTMLElement {
  open(book: unknown): Promise<void>;
  init(options?: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number | { index: number }): Promise<unknown>;
  goToFraction(fraction: number): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  close(): void;
  renderer?: HTMLElement | null;
  book: {
    metadata: Record<string, unknown>;
    toc: Array<{ label: string; href: string; subitems: unknown }> | null;
    dir?: string;
    sections?: Array<{ linear?: string }>;
  } | null;
}

interface HTMLElementTagNameMap {
  "foliate-view": FoliateView;
}

declare module "foliate-js/view.js";
