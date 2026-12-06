/*
 * Copyright 2026 Alex Degner (alex@ergofox.me)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Click / long-press on a word expands to the sentence that contains it, so
// the selection actions (explain / translate / summarize) always get enough
// context. Works on the main document and inside foliate's iframes alike.
// Also owns the shared selection reporting: both engines build the same
// SelectionInfo payload from a finished selection.

import type {SelectionInfo} from "./llm";

export interface SentenceRange {
    range: Range;
    text: string;
}

// sentence content stays within one block element; a section wrapper with no
// paragraphs falls back to a length cap below
const BLOCK_SELECTOR =
    "p, div, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, dd, dt, figcaption";
const MAX_SENTENCE = 600;

// ellipsis (… or "...") does not end a sentence — praise blurbs and
// interrupted quotes are full of mid-sentence dots
const isTerminatorAt = (text: string, i: number): boolean => {
    const ch = text[i];
    if ("!?。！？".includes(ch)) return true;
    if (ch === ".") return text[i + 1] !== "." && text[i - 1] !== ".";
    return false;
};

type CaretDoc = Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => {offsetNode: Node; offset: number} | null;
};

/** Text position under a viewport point (local coordinates for iframes). */
export function caretAtPoint(
    doc: Document,
    x: number,
    y: number,
): {node: Node; offset: number} | null {
    const d = doc as CaretDoc;
    if (d.caretRangeFromPoint) {
        const r = d.caretRangeFromPoint(x, y);
        return r ? {node: r.startContainer, offset: r.startOffset} : null;
    }
    if (d.caretPositionFromPoint) {
        const p = d.caretPositionFromPoint(x, y);
        return p ? {node: p.offsetNode, offset: p.offset} : null;
    }
    return null;
}

/** The sentence containing the given text position, as a DOM range. */
export function sentenceAt(
    doc: Document,
    node: Node,
    offset: number,
): SentenceRange | null {
    // clicks land on elements as often as on text; dive to some text
    if (node.nodeType !== Node.TEXT_NODE) {
        const el = node as Element;
        const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const first = walker.nextNode();
        if (!first) return null;
        node = first;
        offset = 0;
    }

    const host =
        (node.parentElement as HTMLElement | null)?.closest(BLOCK_SELECTOR) ??
        doc.body;
    if (!host) return null;

    // map the block's concatenated text back onto its text nodes
    const segments: Array<{node: Text; start: number; end: number}> = [];
    let full = "";
    const walker = doc.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
        const t = cur as Text;
        const value = t.nodeValue ?? "";
        if (!value) continue;
        segments.push({node: t, start: full.length, end: full.length + value.length});
        full += value;
    }
    if (!full.trim()) return null;

    let click = -1;
    for (const seg of segments) {
        if (seg.node === node) {
            click = seg.start + Math.min(offset, seg.node.nodeValue?.length ?? 0);
            break;
        }
    }
    if (click < 0) return null;

    // sentence start: after the closest terminator to the left
    let start = 0;
    for (let i = Math.min(click - 1, full.length - 1); i >= 0; i--) {
        if (isTerminatorAt(full, i)) {
            start = i + 1;
            while (start < click && /\s/.test(full[start])) start++;
            break;
        }
    }
    // sentence end: the next terminator (or the end of the block)
    let end = full.length;
    let boundedRight = false;
    for (let i = click; i < full.length; i++) {
        if (isTerminatorAt(full, i)) {
            end = i + 1;
            boundedRight = true;
            break;
        }
    }
    // sentence detection failed (no terminator after the click — poetry
    // lines, praise blurbs, headings): fall back to 10 words centered on
    // the clicked word instead of grabbing the whole block
    if (!boundedRight) {
        const words: Array<[number, number]> = [];
        const re = /\S+/g;
        for (let m = re.exec(full); m; m = re.exec(full)) {
            words.push([m.index, m.index + m[0].length]);
        }
        if (words.length > 10) {
            let idx = 0;
            for (let i = 0; i < words.length; i++) {
                if (click >= words[i][0] && click < words[i][1]) {
                    idx = i;
                    break;
                }
            }
            const from = Math.max(0, Math.min(idx - 4, words.length - 10));
            start = words[from][0];
            end = words[from + 9][1];
        }
    }
    // hard cap for pathological blocks without any whitespace structure
    if (end - start > MAX_SENTENCE) {
        end = start + MAX_SENTENCE;
        while (end > start && !/\s/.test(full[end - 1])) end--;
    }
    while (start < end && /\s/.test(full[start])) start++;
    while (end > start && /\s/.test(full[end - 1])) end--;
    if (end - start < 2) return null;

    const range = doc.createRange();
    let opened = false;
    for (const seg of segments) {
        if (!opened && start >= seg.start && start < seg.end) {
            range.setStart(seg.node, start - seg.start);
            opened = true;
        }
        if (opened && end > seg.start && end <= seg.end) {
            range.setEnd(seg.node, end - seg.start);
            return {range, text: range.toString()};
        }
    }
    return null;
}

/**
 * Long-press (500 ms without 10 px of movement) → the sentence under the
 * press point. Returns a disposer; used by both engines.
 */
export function attachLongPress(
    host: EventTarget,
    getDoc: () => Document | null,
    onSelect: (sentence: SentenceRange) => void,
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: {x: number; y: number} | null = null;

    const down = (e: Event) => {
        const pe = e as PointerEvent;
        if (pe.pointerType === "mouse" && pe.button !== 0) return;
        start = {x: pe.clientX, y: pe.clientY};
        timer = setTimeout(() => {
            timer = undefined;
            const doc = getDoc();
            const at = start;
            if (!doc || !at) return;
            const caret = caretAtPoint(doc, at.x, at.y);
            if (!caret) return;
            const sentence = sentenceAt(doc, caret.node, caret.offset);
            if (sentence) onSelect(sentence);
        }, 500);
    };
    const move = (e: Event) => {
        if (!timer || !start) return;
        const pe = e as PointerEvent;
        if (Math.abs(pe.clientX - start.x) > 10 || Math.abs(pe.clientY - start.y) > 10) {
            clearTimeout(timer);
            timer = undefined;
        }
    };
    const cancel = () => {
        if (timer) {
            clearTimeout(timer);
            timer = undefined;
        }
    };
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", cancel);
    host.addEventListener("pointercancel", cancel);
    return () => {
        host.removeEventListener("pointerdown", down);
        host.removeEventListener("pointermove", move);
        host.removeEventListener("pointerup", cancel);
        host.removeEventListener("pointercancel", cancel);
        cancel();
    };
}

/** Replace the current selection with `range` (the sentence pickers use it). */
export function selectRange(doc: Document, range: Range): void {
    const sel = doc.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
}

/** Select the sentence under a viewport point; false when there is none. */
export function selectSentenceAt(doc: Document, x: number, y: number): boolean {
    const sel = doc.getSelection();
    if (!sel || !sel.isCollapsed) return false;
    const caret = caretAtPoint(doc, x, y);
    if (!caret) return false;
    const sentence = sentenceAt(doc, caret.node, caret.offset);
    if (!sentence) return false;
    selectRange(doc, sentence.range);
    return true;
}

/** The finished selection of a document as the payload the AI menu floats
 *  over, or null when there is nothing to report: collapsed, empty text,
 *  a zero-size rect, or (with `bounds`) a selection reaching outside. */
export function selectionInfo(
    doc: Document,
    opts: {
        /** seamless flow: the selection must live inside the reading area */
        bounds?: HTMLElement;
        /** iframes: translate the frame-local rect into main-document
         *  coordinates by the frame's offset */
        translateRect?: (rect: DOMRect) => Omit<SelectionInfo, "text">;
    } = {},
): SelectionInfo | null {
    const sel = doc.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    if (
        opts.bounds &&
        (!opts.bounds.contains(sel.anchorNode) ||
            !opts.bounds.contains(sel.focusNode))
    ) {
        return null;
    }
    const text = sel.toString();
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!text.trim() || (!rect.width && !rect.height)) return null;
    if (opts.translateRect) return {...opts.translateRect(rect), text};
    return {
        text,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
    };
}
