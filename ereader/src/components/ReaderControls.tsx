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

import {Component, type JSX} from "preact/compat";
import {Button} from "react-bulma-components";
import {
    FaBolt,
    FaCircleHalfStroke,
    FaFillDrip,
    FaMicrochip,
    FaRotateLeft,
    FaTableColumns,
    FaTableList,
    FaTextHeight,
} from "react-icons/fa6";
import type {FlowMode} from "./BookReader";
import type {GpuMode} from "./BookReader/llm";
import {PANEL_BACKGROUND} from "./BookReader/background";
import {modelLabel} from "./BookReader/llm";
import {saveLineHeight, saveReadingBackground, saveTextScale} from "../settings";
import "./ReaderControls.scss";

// the reader settings the strip owns; the parent keeps the current values and
// applies the patch the strip emits
export interface ReaderControlsValues {
    flowMode: FlowMode;
    textScale: number;
    lineHeight: number;
    readingBackground: string;
}

export interface ReaderControlsProps extends ReaderControlsValues {
    llmModel: string;
    /** the user's GPU preference for the on-device model */
    gpuMode: GpuMode;
    onGpuModeChange: (mode: GpuMode) => void;
    onOpenModelPicker: () => void;
    /** receives only the values the strip changed */
    onChange: (patch: Partial<ReaderControlsValues>) => void;
}

// the GPU preference cycles through these on every click; the descriptions
// double as the button titles, the icon changes with the mode
const GPU_MODES: Array<{
    mode: GpuMode;
    label: string;
    title: string;
    icon: JSX.Element;
}> = [
    {
        mode: "auto",
        label: "Auto",
        title: "GPU acceleration: automatic",
        icon: <FaCircleHalfStroke/>,
    },
    {
        mode: "cpu",
        label: "CPU",
        title: "GPU acceleration: off (CPU only)",
        icon: <FaMicrochip/>,
    },
    {
        mode: "gpu",
        label: "GPU",
        title: "GPU acceleration: forced on",
        icon: <FaBolt/>,
    },
];

// the next GPU preference in the auto -> cpu -> gpu cycle
const nextGpuMode = (mode: GpuMode): GpuMode => {
    const at = GPU_MODES.findIndex((entry) => entry.mode === mode);
    return GPU_MODES[(at + 1) % GPU_MODES.length].mode;
};

const MIN_TEXT_SCALE = 0.5;
const MAX_TEXT_SCALE = 3;
const MIN_LINE_HEIGHT = 1.2;
const MAX_LINE_HEIGHT = 2.4;
const DEFAULT_TEXT_SCALE = 1;
const DEFAULT_LINE_HEIGHT = 1.6;

// background presets: white (default), panel color, gray paper, yellowed paper
const READING_BACKGROUNDS = [
    {name: "White background", code: "white", value: "#ffffff"},
    // the panel preset: desktop panel gray, mobile tinted surface
    {name: "Panel color", code: "panel", value: PANEL_BACKGROUND},
    {name: "Gray paper", code: "grayed", value: "#e0e0dd"},
    {name: "Yellowed paper", code: "yellowed", value: "#eae0c0"},
];

const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));

// the control strip owns all of its actions: it clamps the next value, writes
// the persisted settings itself and hands the resulting patch to the reader
// session (which feeds the engines). BookReader/App only apply the patch.
export class ReaderControls extends Component<ReaderControlsProps> {
    private setTextScale = (scale: number) => {
        const textScale = clamp(scale, MIN_TEXT_SCALE, MAX_TEXT_SCALE);
        if (textScale === this.props.textScale) return;
        void saveTextScale(textScale);
        this.props.onChange({textScale});
    };

    private setLineHeight = (value: number) => {
        const lineHeight = clamp(value, MIN_LINE_HEIGHT, MAX_LINE_HEIGHT);
        if (lineHeight === this.props.lineHeight) return;
        void saveLineHeight(lineHeight);
        this.props.onChange({lineHeight});
    };

    private setReadingBackground = (value: string) => {
        if (value === this.props.readingBackground) return;
        void saveReadingBackground(value);
        this.props.onChange({readingBackground: value});
    };

    private toggleFlow = () => {
        this.props.onChange({
            flowMode: this.props.flowMode === "scrolled" ? "paginated" : "scrolled",
        });
    };

    private cycleGpuMode = () => {
        this.props.onGpuModeChange(nextGpuMode(this.props.gpuMode));
    };

    render() {
        const {
            flowMode,
            textScale,
            lineHeight,
            readingBackground,
            llmModel,
            gpuMode,
            onOpenModelPicker,
        } = this.props;
        // both stepper groups share one three-button shape: decrease by
        // /1.1, reset to the default, increase by x1.1
        const steppers = [
            {
                group: "text-size-group",
                title: "text size",
                value: textScale,
                reset: DEFAULT_TEXT_SCALE,
                set: (v: number) => this.setTextScale(v),
                minus: <span className="letter-a">A&nbsp;-</span>,
                plus: <span className="letter-a">A&nbsp;+</span>,
            },
            {
                group: "line-height-group",
                title: "line spacing",
                value: lineHeight,
                reset: DEFAULT_LINE_HEIGHT,
                set: (v: number) => this.setLineHeight(v),
                minus: <><FaTextHeight/>&nbsp;-</>,
                plus: <><FaTextHeight/> &nbsp;+</>,
            },
        ];
        return (
            <div className="reader-controls">
                <div className="background-group">
                    {READING_BACKGROUNDS.map(({name, code, value}) => (
                        <Button
                            key={value}
                            className="swatch-btn"
                            title={name}
                            onClick={() => this.setReadingBackground(value)}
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

                {/* line spacing group and the model/layout row are separate
                    wrap units: each moves to a new line as a whole */}
                {steppers.map(({group, title, value, reset, set, minus, plus}) => (
                    <div className={group} key={group}>
                        <Button
                            className="control-btn"
                            title={`Decrease ${title}`}
                            onClick={() => set(value / 1.1)}
                        >
                            {minus}
                        </Button>
                        <Button
                            className="control-btn"
                            title={`Reset ${title}`}
                            onClick={() => set(reset)}
                        >
                            <FaRotateLeft/>
                        </Button>
                        <Button
                            className="control-btn"
                            title={`Increase ${title}`}
                            onClick={() => set(value * 1.1)}
                        >
                            {plus}
                        </Button>
                    </div>
                ))}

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
                        className="control-btn gpu-btn"
                        title={GPU_MODES.find((entry) => entry.mode === gpuMode)?.title}
                        onClick={this.cycleGpuMode}
                    >
                        {GPU_MODES.find((entry) => entry.mode === gpuMode)?.icon}
                        {"\u00A0"}
                        <span className="model-btn-label">
                            {GPU_MODES.find((entry) => entry.mode === gpuMode)?.label}
                        </span>
                    </Button>

                    <Button
                        className="control-btn flow-btn"
                        title={flowMode === "scrolled" ? "Paginated mode" : "Scrolling mode"}
                        onClick={this.toggleFlow}
                    >
                        {flowMode === "scrolled" ? <FaTableColumns/> : <FaTableList/>}
                    </Button>
                </div>
            </div>
        );
    }
}
