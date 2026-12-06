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

// The empty-state screen shown before a library root has been picked. A
// stateless child of the browser; the markup and its class hooks live in
// the parent's FileBrowser.scss.

import {Component} from "preact/compat";
import {Container, Heading, Section} from "react-bulma-components";

export class FileWelcome extends Component {
    render() {
        return (
            <Section>
                <Container>
                    <Heading size={4} className="has-text-centered">
                        EReader
                    </Heading>
                    <p className="has-text-centered">
                        Select a book folder using the top bar.
                        <br />
                        Supported formats: EPUB, MOBI, AZW3, FB2, CBZ.
                    </p>
                </Container>
            </Section>
        );
    }
}
