import {Component} from "preact/compat";
import {Button} from "react-bulma-components";
import {
    FaTableColumns,
    FaTableList,
    FaTextHeight,
} from "react-icons/fa6";
import type {FlowMode} from "./BookReader";

export interface ReaderControlsProps {
    flowMode: FlowMode;
    textScale: number;
    lineHeight: number;
    onTextScale: (scale: number) => void;
    onLineHeight: (value: number) => void;
    onToggleFlow: () => void;
}

// presentation-only control strip: the text size group is centered in the
// panel, the layout mode toggle is pinned to the right edge
const TEXT_SIZE_MIN = 0.5;
const TEXT_SIZE_MAX = 3.0;
const LINE_HEIGHT_MIN = 1.0;
const LINE_HEIGHT_MAX = 3.0;

export class ReaderControls extends Component<ReaderControlsProps> {
    render() {
        const {
            flowMode,
            textScale,
            lineHeight,
            onTextScale,
            onLineHeight,
            onToggleFlow,
        } = this.props;
        return (
            <div className="reader-controls">
                <div className="text-size-group">
                    <Button
                        className="control-btn"
                        title="Decrease text size"
                        onClick={() => onTextScale(Math.max(TEXT_SIZE_MIN, textScale / 1.1))}
                    disabled={textScale <= TEXT_SIZE_MIN}
                    >
                        <span className="letter-a">A&nbsp;-</span>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Reset text size"
                        onClick={() => onTextScale(1)}
                    >
                        <span className="letter-a">A</span>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Increase text size"
                        onClick={() => onTextScale(Math.min(TEXT_SIZE_MAX, textScale * 1.1))}
                    disabled={textScale >= TEXT_SIZE_MAX}
                    >
                        <span className="letter-a">A&nbsp;+</span>
                    </Button>
                </div>

                <div className="controls-spacer"/>

                <div className="line-height-group">
                    <Button
                        className="control-btn"
                        title="Decrease line spacing"
                        onClick={() => onLineHeight(Math.max(LINE_HEIGHT_MIN, lineHeight / 1.1))}
                    disabled={lineHeight <= LINE_HEIGHT_MIN}
                    >
                        <FaTextHeight/>&nbsp;-
                    </Button>
                    <Button
                        className="control-btn"
                        title="Reset line spacing"
                        onClick={() => onLineHeight(1.6)}
                    >
                        <FaTextHeight/>
                    </Button>
                    <Button
                        className="control-btn"
                        title="Increase line spacing"
                        onClick={() => onLineHeight(Math.min(LINE_HEIGHT_MAX, lineHeight * 1.1))}
                    disabled={lineHeight >= LINE_HEIGHT_MAX}
                    >
                        <FaTextHeight/> &nbsp;+
                    </Button>
                </div>

                <Button
                    className="control-btn flow-btn"
                    title={flowMode === "scrolled" ? "Paginated mode" : "Scrolling mode"}
                    onClick={onToggleFlow}
                >
                    {flowMode === "scrolled" ? <FaTableColumns/> : <FaTableList/>}
                </Button>
            </div>
        );
    }
}
