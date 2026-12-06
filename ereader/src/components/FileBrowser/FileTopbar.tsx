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

// The library top bar: folder picker, current path and the sort toggles.
// A presentational child of the browser — the sorting cycles and their
// persistence stay with FileBrowser; the bar only reports the clicks.
// The markup and its class hooks live in the parent's FileBrowser.scss.

import {Component} from "preact/compat";
import {Button, Navbar} from "react-bulma-components";
import {FaCaretDown, FaCaretUp, FaFolder, FaFolderTree} from "react-icons/fa6";
import type {SortDir} from "../FileBrowser";

interface FileTopbarProps {
    /** the picked root name + relative dir on mobile, or null before pick */
    folderDisplay: string | null;
    loading: boolean;
    nameSort: SortDir;
    dateSort: SortDir;
    deepScan: boolean;
    onPickFolder: () => void;
    onCycleNameSort: () => void;
    onCycleDateSort: () => void;
    onToggleDeepScan: () => void;
}

export class FileTopbar extends Component<FileTopbarProps> {
    // both sort toggles share the tri-state shape: the active fill, the
    // direction caret and the matching title for each state
    private sortButton(
        label: string,
        dir: SortDir,
        titles: [string, string, string],
        onClick: () => void,
    ) {
        return (
            <Button
                size="small"
                className={"sort-btn" + (dir !== "off" ? " is-primary" : "")}
                title={dir === "off" ? titles[0] : dir === "asc" ? titles[1] : titles[2]}
                onClick={onClick}
            >
                {label}
                {dir === "asc" && <FaCaretUp />}
                {dir === "desc" && <FaCaretDown />}
            </Button>
        );
    }

    render() {
        const {
            folderDisplay,
            loading,
            nameSort,
            dateSort,
            deepScan,
            onPickFolder,
            onCycleNameSort,
            onCycleDateSort,
            onToggleDeepScan,
        } = this.props;
        return (
            <Navbar className="topbar">
                <Navbar.Brand>
                    <Navbar.Item renderAs="div">
                        <Button
                            size="small"
                            className="folder-btn"
                            title="Choose folder"
                            onClick={onPickFolder}
                        >
                            <FaFolder />
                        </Button>
                    </Navbar.Item>
                    <Navbar.Item
                        renderAs="div"
                        className="folder-path"
                        title={folderDisplay ?? ""}
                    >
                        {folderDisplay ?? "No folder selected"}
                    </Navbar.Item>
                    <Navbar.Item renderAs="div" className="sort-slot">
                        {this.sortButton(
                            "Name",
                            nameSort,
                            ["Sort by name", "Sorted by name, ascending", "Sorted by name, descending"],
                            onCycleNameSort,
                        )}
                        {this.sortButton(
                            "Modified",
                            dateSort,
                            ["Sort by modification date", "Sorted by date, oldest first", "Sorted by date, newest first"],
                            onCycleDateSort,
                        )}
                        <Button
                            size="small"
                            className={"sort-btn" + (deepScan ? " is-primary" : "")}
                            title={
                                deepScan
                                    ? "Recursive library view is on: showing every supported file in subfolders"
                                    : "Scan all subfolders and show every supported file"
                            }
                            onClick={onToggleDeepScan}
                        >
                            <FaFolderTree />
                        </Button>
                    </Navbar.Item>
                    {loading && (
                        <Navbar.Item renderAs="div" className="loading-note">
                            Loading…
                        </Navbar.Item>
                    )}
                </Navbar.Brand>
            </Navbar>
        );
    }
}
