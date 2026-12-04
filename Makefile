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

# release apk for 64-bit ARM devices. armv7 is not built: llama.cpp's
# Vulkan backend does not cross-compile for 32-bit ARM, and a device with
# 4 GB of RAM (the minimum for the on-device model) is aarch64 anyway.
ANDROID_TARGETS := --target aarch64

android-init:
	docker compose run --rm ereader cargo tauri android init

# GRADLE_OPTS keeps the Gradle daemon from OOMing (exit 137) on this box.
# The LLM model is NOT bundled: the app downloads it into its data dir on
# first start (see src-tauri/src/llm.rs).
android-release:
	docker compose run --rm ereader sh -c \
		"GRADLE_OPTS=-Xmx2g cargo tauri android build $(ANDROID_TARGETS)"
