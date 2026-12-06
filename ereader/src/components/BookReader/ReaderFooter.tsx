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

// The reader footer: the reading progress bar and its whole-number percent.
// A presentational child of the reader; the progress value comes from the
// last relocate event. Fixed-layout books hide the footer entirely. The
// markup and its class hooks live in the parent's BookReader.scss.

import {Component} from "preact/compat";
import {Progress} from "react-bulma-components";

interface ReaderFooterProps {
    progress: number;
}

export class ReaderFooter extends Component<ReaderFooterProps> {
    render() {
        const {progress} = this.props;
        return (
            <footer className="reader-footer">
                <div className="progress-wrap">
                    <Progress
                        className="reader-progress"
                        color="primary"
                        max={100}
                        value={progress}
                    />
                    <span className="reader-percent">{progress}%</span>
                </div>
            </footer>
        );
    }
}
