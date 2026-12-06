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

// The floating menu over a finished selection: the three AI actions plus
// the plain copy/search actions. A presentational child of SelectionActions
// — the window-fit correction (fitMenu) stays with the parent, which owns
// the menu ref and the re-measure frame; the style comes in precomputed.
// The markup and its class hooks live in the parent's SelectionActions.scss.

import type {JSX} from "preact/compat";
import {Component} from "preact/compat";
import {writeText} from "@tauri-apps/plugin-clipboard-manager";
import {openUrl} from "@tauri-apps/plugin-opener";
import {
    FaAlignLeft,
    FaEarthEurope,
    FaGlobe,
    FaRegCopy,
    FaWandMagicSparkles,
} from "react-icons/fa6";
import type {LlmActionName, SelectionInfo} from "../BookReader/llm";

interface SelectionMenuProps {
    selection: SelectionInfo;
    // anchored position + the fitMenu correction, computed by the parent
    style: JSX.CSSProperties;
    // the parent measures this element to clamp it into the window
    onRef: (el: HTMLDivElement | null) => void;
    onAction: (action: LlmActionName) => void;
    // copy and search are plain actions: they dismiss the menu afterwards
    onDismiss: () => void;
}

const ACTIONS: Array<{action: LlmActionName; label: string; icon: JSX.Element}> = [
    {action: "explain", label: "Explain", icon: <FaWandMagicSparkles/>},
    {action: "translate", label: "Translate", icon: <FaEarthEurope/>},
    {action: "summarize", label: "Summarize", icon: <FaAlignLeft/>},
];

export class SelectionMenu extends Component<SelectionMenuProps> {
    private copy = (text: string) => {
        void (async () => {
            try {
                await writeText(text);
            } catch (e) {
                console.error("copy failed:", e);
            } finally {
                this.props.onDismiss();
            }
        })();
    };

    private search = (text: string) => {
        void openUrl(
            "https://duckduckgo.com/?q=" + encodeURIComponent(text.trim()),
        )
            .catch((e) => console.error("search failed:", e))
            .finally(() => this.props.onDismiss());
    };

    render() {
        const {selection, style, onRef, onAction} = this.props;
        return (
            <div className="ai-menu" ref={onRef} style={style} role="menu">
                {ACTIONS.map((item) => (
                    <button
                        key={item.action}
                        type="button"
                        className="ai-menu-btn"
                        onClick={() => onAction(item.action)}
                    >
                        {item.icon}
                        <span>{item.label}</span>
                    </button>
                ))}
                <span className="ai-menu-divider" role="separator"/>
                <button
                    type="button"
                    className="ai-menu-btn ai-copy-btn"
                    title="Copy selection"
                    onClick={() => this.copy(selection.text)}
                >
                    <FaRegCopy/>
                    <span>Copy</span>
                </button>
                <button
                    type="button"
                    className="ai-menu-btn ai-search-btn"
                    title="Search the web"
                    onClick={() => this.search(selection.text)}
                >
                    <FaGlobe/>
                    <span>Search</span>
                </button>
            </div>
        );
    }
}
