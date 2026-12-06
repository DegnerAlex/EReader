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

// The reader top bar: back to the library, the table-of-contents toggle
// and the settings (control strip) toggle. A presentational child of the
// reader; the toggles and their persistence stay with BookReader. The
// markup and its class hooks live in the parent's BookReader.scss.

import {Component} from "preact/compat";
import {Button, Navbar} from "react-bulma-components";
import {FaChevronLeft, FaGear, FaListUl} from "react-icons/fa6";

interface ReaderTopbarProps {
    bookTitle: string;
    tocCount: number;
    tocOpen: boolean;
    controlsOpen: boolean;
    onBack: () => void;
    onToggleToc: () => void;
    onToggleControls: () => void;
}

export class ReaderTopbar extends Component<ReaderTopbarProps> {
    render() {
        const {
            bookTitle,
            tocCount,
            tocOpen,
            controlsOpen,
            onBack,
            onToggleToc,
            onToggleControls,
        } = this.props;
        return (
            <Navbar className="topbar topbar-plain">
                <Navbar.Brand>
                    <Navbar.Item renderAs="div">
                        <Button
                            size="small"
                            className="back-btn"
                            title="Back to files"
                            onClick={onBack}
                        >
                            <FaChevronLeft/>
                        </Button>
                    </Navbar.Item>
                    <Navbar.Item renderAs="div">
                        <Button
                            size="small"
                            color={tocOpen ? "primary" : undefined}
                            className="toc-toggle"
                            title={tocOpen ? "Hide table of contents" : "Show table of contents"}
                            onClick={onToggleToc}
                            disabled={!tocCount}
                        >
                            <FaListUl/>
                        </Button>
                    </Navbar.Item>
                </Navbar.Brand>
                <div className="book-title" title={bookTitle}>
                    {bookTitle}
                </div>
                <Navbar.Item renderAs="div" className="gear-slot">
                    <Button
                        size="small"
                        color={controlsOpen ? "primary" : undefined}
                        className="gear-btn"
                        title={controlsOpen ? "Hide settings" : "Show settings"}
                        onClick={onToggleControls}
                    >
                        <FaGear/>
                    </Button>
                </Navbar.Item>
            </Navbar>
        );
    }
}
