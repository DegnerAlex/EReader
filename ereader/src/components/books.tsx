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

import {
  FaBookOpen,
  FaFile,
  FaFilePdf,
  FaFolder,
  FaImage,
} from "react-icons/fa6";

// TOC types are shared across the book-utils helpers, the reader and the
// app shell
export type TocItem = { label: string; href: string; subitems: TocItem[] | null };
export type FlatTocItem = TocItem & { depth: number };
export const EBOOK_EXTENSIONS = [
  "epub",
  "mobi",
  "azw3",
  "azw",
  "fb2",
  "fbz",
  "cbz",
  "pdf",
];

export const extension = (name: string) =>
  name.split(".").pop()?.toLowerCase() ?? "";

export const isEbook = (name: string) => EBOOK_EXTENSIONS.includes(extension(name));

export const iconFor = (name: string, isDirectory?: boolean) => {
  if (isDirectory) return <FaFolder />;
  switch (extension(name)) {
    case "pdf":
      return <FaFilePdf />;
    case "cbz":
      return <FaImage />;
    case "epub":
    case "mobi":
    case "azw3":
    case "azw":
    case "fb2":
    case "fbz":
      return <FaBookOpen />;
    default:
      return <FaFile />;
  }
};

export const flattenToc = (items: TocItem[], depth = 0): FlatTocItem[] =>
  items.flatMap((item) => [
    { ...item, depth },
    ...flattenToc(item.subitems ?? [], depth + 1),
  ]);

export const joinPath = (dir: string, name: string) =>
  `${dir.replace(/\/$/, "")}/${name}`;

// injected into the paginator's per-section styles: the same reader
// typography the seamless (scroll) mode applies (book styles are stripped
// there), so both modes render the text identically. Only content-level
// elements are touched — the paginator fully controls html/body geometry
// (columns, height, overflow) for pagination
export const textScaleCss = (scale: number, lineHeight: number) => `
  html { color-scheme: light dark; }
  html, body {
    font-family: Roboto, "Noto Sans", "Segoe UI", Arial, sans-serif !important;
    font-size: ${+(16 * scale).toFixed(2)}px !important;
  }
  body { line-height: ${lineHeight} !important; color: #1c1c1e !important; }
  p { margin: 0 0 0.8em !important; }
  h1, h2, h3, h4, h5, h6 {
    margin: 1.2em 0 0.5em !important;
    line-height: 1.25 !important;
  }
  blockquote {
    margin: 1em 1.5em !important;
    padding-left: 0.8em !important;
    border-left: 3px solid rgba(128, 128, 128, 0.4) !important;
  }
  hr {
    border: 0 !important;
    border-top: 1px solid rgba(128, 128, 128, 0.4) !important;
    margin: 1.5em 0 !important;
  }
  table { border-collapse: collapse !important; margin: 1em 0 !important; }
  td, th {
    border: 1px solid rgba(128, 128, 128, 0.4) !important;
    padding: 0.3em 0.5em !important;
  }
  pre {
    white-space: pre-wrap !important;
    overflow-wrap: break-word !important;
  }
  img, svg, image {
    max-width: 100% !important;
    height: auto !important;
  }
  a { color: #6750a4 !important; }
  @media (prefers-color-scheme: dark) {
    body { color: #e5e5e8 !important; }
    a { color: #d0bcff !important; }
  }
`;
