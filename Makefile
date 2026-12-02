# Copyright 2026 Alex Degner (alex@ergofox.me)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Release build for Android, run inside the ereader container.
# The container provides the Android SDK/NDK, JDK 17, the Rust android
# targets and cargo-ndk (see docker/ereader/Dockerfile).
#
# First-time only: initialize the android project
#     make android-init
# Release build:
#     make android-release

.PHONY: android-init android-release

# release apk for the 64-bit ARM devices; add more targets as needed,
# e.g. `--target aarch64 --target armv7`
ANDROID_TARGETS := --target aarch64 --target armv7

android-init:
	docker compose run --rm ereader cargo tauri android init

android-release:
	docker compose run --rm ereader cargo tauri android build $(ANDROID_TARGETS)
