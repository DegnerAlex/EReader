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

// One row of the library list: icon, full name and the size · date meta
// line. A presentational child of the browser — the long-press gesture, the
// tooltip and the actual opening stay with FileBrowser, which owns the
// gesture timers; the row only forwards its DOM events. The markup and its
// class hooks live in the parent's FileBrowser.scss.

import {Component} from "preact/compat";
import type {FileEntry} from "../FileBrowser";
import {iconFor} from "../books";

interface FileRowProps {
    entry: FileEntry;
    /** the browser's openRow: long-press aware, dismisses the tooltip */
    onOpen: () => void;
    /** beginPress: starts the long-press timer for this row */
    onPressStart: (e: PointerEvent) => void;
    /** trackPress: cancels the press when the pointer moves away */
    onPressMove: (e: PointerEvent) => void;
    /** endPress: pointer up / cancel / leave */
    onPressEnd: () => void;
}

function formatSize(bytes: number): string {
    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
    return `${rounded} ${units[unit]}`;
}

// numeric date, no words: 2026.12.02 14:07
const formatDate = (date: Date) =>
    `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.` +
    `${String(date.getDate()).padStart(2, "0")} ` +
    `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

// second line of a row: size and modification time, whatever is known
const formatMeta = (entry: FileEntry) => {
    const parts: string[] = [];
    if (!entry.isDirectory && typeof entry.size === "number") {
        parts.push(formatSize(entry.size));
    }
    if (entry.mtime instanceof Date) parts.push(formatDate(entry.mtime));
    return parts.join(" · ");
};

export class FileRow extends Component<FileRowProps> {
    render() {
        const {entry, onOpen, onPressStart, onPressMove, onPressEnd} = this.props;
        const meta = formatMeta(entry);
        return (
            <div
                className="file-row"
                title={entry.name}
                onClick={() => onOpen()}
                onPointerDown={(e) => onPressStart(e)}
                onPointerMove={onPressMove}
                onPointerUp={onPressEnd}
                onPointerCancel={onPressEnd}
                onPointerLeave={onPressEnd}
                onContextMenu={(e) => e.preventDefault()}
            >
                <span className="file-icon">
                    {iconFor(entry.name, entry.isDirectory)}
                </span>
                <span className="file-text">
                    <span className="file-row-name">{entry.name}</span>
                    {meta && <span className="file-row-meta">{meta}</span>}
                </span>
            </div>
        );
    }
}
