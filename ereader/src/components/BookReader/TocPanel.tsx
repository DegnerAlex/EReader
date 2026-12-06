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

// The floating table of contents. A presentational child of the reader —
// navigation itself stays with BookReader, which routes the jump to the
// active engine. The markup and its class hooks live in the parent's
// BookReader.scss.

import {Component} from "preact/compat";
import {Menu} from "react-bulma-components";
import type {FlatTocItem} from "../books";

interface TocPanelProps {
    toc: FlatTocItem[];
    onTocClick: (item: FlatTocItem) => void;
}

export class TocPanel extends Component<TocPanelProps> {
    render() {
        const {toc, onTocClick} = this.props;
        return (
            <aside className="toc-panel">
                <Menu>
                    <Menu.List>
                        {toc.map((item, i) => (
                            <Menu.List.Item
                                key={i}
                                style={{paddingLeft: `${(item.depth + 1) * 12}px`}}
                                onClick={() => onTocClick(item)}
                            >
                                {item.label}
                            </Menu.List.Item>
                        ))}
                    </Menu.List>
                </Menu>
            </aside>
        );
    }
}
