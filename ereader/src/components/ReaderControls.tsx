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

import {Component} from "preact/compat";
import {Button} from "react-bulma-components";
import {
    FaFillDrip,
    FaMicrochip,
    FaRotateLeft,
    FaTableColumns,
    FaTableList,
    FaTextHeight,
} from "react-icons/fa6";
import type {FlowMode} from "./BookReader";
import {modelLabel} from "./BookReader/llm";
import "./ReaderControls.scss";

export interface ReaderControlsProps {
    flowMode: FlowMode;
    textScale: number;
    lineHeight: number;
    readingBackground: string;
    llmModel: string;
    onOpenModelPicker: () => void;
    onTextScale: (scale: number) => void;
    onLineHeight: (value: number) => void;
    onReadingBackground: (value: string) => void;
    onToggleFlow: () => void;
}

// background presets: white (default), gray paper, yellowed paper
const READING_BACKGROUNDS = [
    {name: "White background", code: "white", value: "#ffffff"},
    // follows the top bar color in both color schemes
    {name: "Panel color", code: "panel", value: "var(--md-surface-container)"},
    {name: "Gray paper", code: "grayed", value: "#e0e0dd"},
    {name: "Yellowed paper", code: "yellowed", value: "#eae0c0"},
];

// presentation-only control strip: background presets, text size group,
// line spacing group, and the layout mode toggle (pinned right)
export class ReaderControls extends Component<ReaderControlsProps> {
    render() {
        const {
            flowMode,
            textScale,
            lineHeight,
            readingBackground,
            llmModel,
            onOpenModelPicker,
            onTextScale,
            onLineHeight,
            onReadingBackground,
            onToggleFlow,
        } = this.props;
        return (
            <div className="reader-controls">
                <div className="background-group">
                    {READING_BACKGROUNDS.map(({name, code, value}) => (
                        <Button
                            key={value}
                            className="swatch-btn"
                            title={name}
                            onClick={() => onReadingBackground(value)}
                        >
                            <FaFillDrip/>&nbsp;
                            <span
                                className={`swatch swatch-${code} ` + (readingBackground === value ? " active" : "")}
                                style={{background: value}}
                            />
                        </Button>
                    ))}
                </div>

                <div className="controls-spacer"/>

                <div className="text-size-group">
                    <Button
                        className="control-btn"
                        title="Decrease text size"
                        onClick={() => onTextScale(Math.max(0.5, textScale / 1.1))}
                    >
                        <span className="letter-a">A&nbsp;-</span>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Reset text size"
                        onClick={() => onTextScale(1)}
                    >
                        <FaRotateLeft/>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Increase text size"
                        onClick={() => onTextScale(Math.min(3, textScale * 1.1))}
                    >
                        <span className="letter-a">A&nbsp;+</span>
                    </Button>
                </div>

                <div className="controls-spacer"/>

                {/* line spacing group and the model/layout row are separate
                    wrap units: each moves to a new line as a whole */}
                <div className="line-height-group">
                    <Button
                        className="control-btn"
                        title="Decrease line spacing"
                        onClick={() => onLineHeight(Math.max(1.2, lineHeight / 1.1))}
                    >
                        <FaTextHeight/>
                        &nbsp;-
                    </Button>
                    <Button
                        className="control-btn"
                        title="Reset line spacing"
                        onClick={() => onLineHeight(1.6)}
                    >
                        <FaRotateLeft/>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Increase line spacing"
                        onClick={() => onLineHeight(Math.min(2.4, lineHeight * 1.1))}
                    >
                        <FaTextHeight/> &nbsp;+
                    </Button>
                </div>

                <div className="controls-spacer"/>

                <div className="model-flow-group">
                    <Button
                        className="control-btn model-btn"
                        title={`Local model: ${modelLabel(llmModel)}`}
                        onClick={onOpenModelPicker}
                    >
                        <FaMicrochip/>
                        <span className="model-btn-label">{modelLabel(llmModel)}</span>
                    </Button>

                    <Button
                        className="control-btn flow-btn"
                        title={flowMode === "scrolled" ? "Paginated mode" : "Scrolling mode"}
                        onClick={onToggleFlow}
                    >
                        {flowMode === "scrolled" ? <FaTableColumns/> : <FaTableList/>}
                    </Button>
                </div>
            </div>
        );
    }
}
