import { Component } from "preact/compat";
import { Button } from "react-bulma-components";
import {
  FaMinus,
  FaPlus,
  FaRotateLeft,
  FaTableColumns,
  FaTableList,
  FaTextHeight,
} from "react-icons/fa6";
import type { FlowMode } from "./BookReader";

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
export class ReaderControls extends Component<ReaderControlsProps> {
  render() {
    const { flowMode, textScale, lineHeight, onTextScale, onLineHeight, onToggleFlow } = this.props;
    return (
      <div className="reader-controls">
        <div className="text-size-group">
          <Button
            className="control-btn"
            title="Decrease text size"
            onClick={() => onTextScale(Math.max(0.5, textScale / 1.1))}
          >
            <span className="letter-a">A</span>
            <FaMinus />
          </Button>
          <Button
            className="control-btn"
            title="Reset text size"
            onClick={() => onTextScale(1)}
          >
            <FaRotateLeft />
          </Button>
          <Button
            className="control-btn"
            title="Increase text size"
            onClick={() => onTextScale(Math.min(3, textScale * 1.1))}
          >
            <span className="letter-a">A</span>
            <FaPlus />
          </Button>
        </div>

        <div className="controls-spacer" />

        <div className="line-height-group">
          <Button
            className="control-btn"
            title="Decrease line spacing"
            onClick={() => onLineHeight(Math.max(1.2, lineHeight / 1.1))}
          >
            <FaTextHeight />
            <FaMinus />
          </Button>
          <Button
            className="control-btn"
            title="Reset line spacing"
            onClick={() => onLineHeight(1.6)}
          >
            <FaRotateLeft />
          </Button>
          <Button
            className="control-btn"
            title="Increase line spacing"
            onClick={() => onLineHeight(Math.min(2.4, lineHeight * 1.1))}
          >
            <FaTextHeight />
            <FaPlus />
          </Button>
        </div>

        <Button
          className="control-btn flow-btn"
          title={flowMode === "scrolled" ? "Paginated mode" : "Scrolling mode"}
          onClick={onToggleFlow}
        >
          {flowMode === "scrolled" ? <FaTableColumns /> : <FaTableList />}
        </Button>
      </div>
    );
  }
}
