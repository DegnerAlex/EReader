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
