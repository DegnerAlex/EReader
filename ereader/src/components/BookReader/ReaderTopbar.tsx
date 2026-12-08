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
// and the settings (control strip) toggle. The book title shows a tooltip
// with the full file name on tap/click (truncated in the bar). A
// presentational child of the reader; the toggles and their persistence
// stay with BookReader. The markup and its class hooks live in the
// parent's BookReader.scss.

import {Component, type JSX} from "preact/compat";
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

interface TipPos {
    left: number;
    top: number;
}

export class ReaderTopbar extends Component<ReaderTopbarProps> {
    state: {tip: TipPos | null} = {tip: null};

    private titleEl: HTMLElement | null = null;
    private bubbleEl: HTMLDivElement | null = null;
    private hideTimer: ReturnType<typeof setTimeout> | undefined;

    componentDidMount() {
        // any new press, scroll or resize dismisses the tooltip
        document.addEventListener("pointerdown", this.hideTip);
        window.addEventListener("scroll", this.hideTip, true);
        window.addEventListener("resize", this.hideTip);
    }

    componentWillUnmount() {
        document.removeEventListener("pointerdown", this.hideTip);
        window.removeEventListener("scroll", this.hideTip, true);
        window.removeEventListener("resize", this.hideTip);
        clearTimeout(this.hideTimer);
    }

    componentDidUpdate(_prevProps: ReaderTopbarProps, prevState: {tip: TipPos | null}) {
        // the bubble is measured after render: the long name wraps first
        if (this.state.tip && !prevState.tip) this.placeTip();
    }

    // the title is truncated by the bar: tapping it shows the full name in
    // a clamped bubble, like the library rows do
    private toggleTip = () => {
        if (this.state.tip) {
            this.hideTip();
            return;
        }
        this.setState({tip: {left: 0, top: 0}});
    };

    private hideTip = () => {
        clearTimeout(this.hideTimer);
        if (this.state.tip) this.setState({tip: null});
    };

    // clamp the bubble into the viewport, centered on the title and flipped
    // below it near the top edge
    private placeTip = () => {
        const title = this.titleEl;
        const bubble = this.bubbleEl;
        if (!title || !bubble) return;
        const t = title.getBoundingClientRect();
        const b = bubble.getBoundingClientRect();
        const margin = 8;
        const left = Math.max(
            margin,
            Math.min(t.left + t.width / 2 - b.width / 2, window.innerWidth - b.width - margin),
        );
        let top = t.top - b.height - 8;
        if (top < margin) top = t.bottom + 8;
        this.setState({tip: {left, top}});
        this.hideTimer = setTimeout(this.hideTip, 2600);
    };

    private bubbleRef = (el: HTMLDivElement | null) => {
        this.bubbleEl = el;
    };

    private titleRef = (el: HTMLElement | null) => {
        this.titleEl = el;
    };

    render() {
        const {bookTitle, tocCount, tocOpen, controlsOpen, onBack, onToggleToc, onToggleControls} =
            this.props;
        const bubble: JSX.Element | null = this.state.tip && (
            <div
                ref={this.bubbleRef}
                className="file-tooltip"
                style={{left: `${this.state.tip.left}px`, top: `${this.state.tip.top}px`}}
            >
                {bookTitle}
            </div>
        );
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
                <div
                    ref={this.titleRef}
                    className="book-title"
                    onClick={this.toggleTip}
                >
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
                {bubble}
            </Navbar>
        );
    }
}
