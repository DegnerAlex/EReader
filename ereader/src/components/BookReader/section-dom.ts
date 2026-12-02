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

// Turns one book section into a DOM subtree that can live inside the merged
// seamless flow: styling/backgrounds stripped, ids namespaced per section,
// internal links rewritten so they keep working in the combined document.

// the shape of `book.sections` used by the seamless flow
export interface BookSection {
  id?: unknown;
  size?: number;
  load?: (this: { id?: unknown }) => Promise<string>;
  unload?: () => void;
}

export const buildSectionEl = async (
  section: BookSection | undefined,
  index: number,
  isCancelled: () => boolean = () => false,
): Promise<HTMLElement | null> => {
  const load = section?.load;
  if (!load) return null;
  // section.load() returns a document URL with all resources
  // (css, images) rewritten to blob URLs
  const url = await load.call(section);
  if (isCancelled()) return null;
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
  const prefix = `s${index}-`;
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
  if (isCancelled()) return null;
  const el = document.createElement("div");
  el.className = "seamless-section";
  el.dataset.index = String(index);
  const fragment = document.createDocumentFragment();
  fragment.append(...Array.from(doc.body.childNodes));
  el.replaceChildren(fragment);
  if (!el.childNodes.length) {
    el.textContent = `⚠ Empty section ${index + 1}`;
  }
  return el;
};
