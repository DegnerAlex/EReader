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

// Pure arithmetic of the seamless flow: cumulative section sizes, mapping a
// reading fraction to a section + offset, and finding the section under a
// viewport position. No DOM, no timers — the readable core of the engine.

import type { BookSection } from "./section-dom";

export interface FlowMetrics {
  totalSize: number;
  cum: number[];
  sizeOf(index: number): number;
  fractionOf(index: number, within: number): number;
  locate(fraction: number): { index: number; within: number };
}

export const createFlowMetrics = (sections: BookSection[]): FlowMetrics => {
  const cum: number[] = [];
  let acc = 0;
  for (const s of sections) {
    cum.push(acc);
    // the same weighting foliate's SectionProgress uses: non-linear
    // sections do not count towards the progress. Otherwise the seamless
    // and the paginated engine would compute fractions in different spaces
    // and an engine switch would land in a different chapter.
    acc += s?.linear === "no" ? 0 : s?.size ?? 1;
  }
  const totalSize = acc || 1;
  // a section with no weight (non-linear) still needs a size for the
  // "within" computation: fall back to 1 so the division stays finite
  const sizeOf = (index: number) => {
    const s = sections[index];
    if (!s || s.linear === "no") return 1;
    return s.size ?? 1;
  };
  const fractionOf = (index: number, within: number) =>
    (cum[index] + within * sizeOf(index)) / totalSize;
  const locate = (fraction: number) => {
    if (fraction <= 0) return { index: 0, within: 0 };
    let index = 0;
    for (let i = 0; i < sections.length; i++) {
      index = i;
      if ((cum[i] + sizeOf(i)) / totalSize >= fraction) break;
    }
    const within = Math.max(
      0,
      Math.min(1, (fraction * totalSize - cum[index]) / sizeOf(index)),
    );
    return { index, within };
  };
  return { totalSize, cum, sizeOf, fractionOf, locate };
};

// the rendered section containing the given scroll position; `fallback` is
// the first section of the contiguous range
export const sectionAt = (
  rendered: Map<number, HTMLElement>,
  contentTop: (el: HTMLElement) => number,
  mid: number,
  fallback: number,
): number => {
  const entries = [...rendered].sort(
    ([, a], [, b]) => contentTop(a) - contentTop(b),
  );
  let best = fallback >= 0 ? fallback : 0;
  for (const [i, el] of entries) {
    if (contentTop(el) <= mid) best = i;
  }
  return best;
};
