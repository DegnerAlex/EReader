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

.PHONY: android-init android-release linux-release appimage deb rpm clean-bundles \
	release release-create release-upload release-tag version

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

# ── Linux release bundles ───────────────────────────────────────────────────
# Built inside the ereader container (Rust + Node toolchain, repo at /srv).
# The LLM model is NOT bundled: the app downloads it into its data dir on
# first start (see src-tauri/src/llm.rs).
#
# All bundles at once:
#     make linux-release
# A single bundle:
#     make appimage
#     make deb
#     make rpm
#
# Output (ereader/src-tauri/target/release/bundle/):
#   appimage/ereader_<version>_amd64.AppImage
#   deb/ereader_<version>_amd64.deb
#   rpm/ereader-<version>-1.x86_64.rpm
#
# The bundle files are written by the container as root; the targets chown
# them back to the host user. To remove them:
#     make clean-bundles
#
# APPIMAGE_EXTRACT_AND_RUN=1 is set for the container (see
# docker-compose.yaml): linuxdeploy is itself an AppImage and cannot mount
# squashfs without FUSE.

# bundler names as understood by `cargo tauri build --bundles`
BUNDLES_APPIMAGE := appimage
BUNDLES_DEB := deb
BUNDLES_RPM := rpm
BUNDLES_ALL := $(BUNDLES_APPIMAGE),$(BUNDLES_DEB),$(BUNDLES_RPM)

# the container builds as root; chown the bundles back to the host user so
# they can be opened, moved and deleted from the host.
# single quotes: $HOST_UID must be expanded by the container shell, not the host
TAURI_BUILD = docker compose run --rm -e HOST_UID=$(shell id -u) \
	-e HOST_GID=$(shell id -g) ereader sh -c \
	'cargo tauri build --bundles $(1) && \
	 chown -R $$HOST_UID:$$HOST_GID /srv/src-tauri/target/release/bundle'

linux-release:
	$(call TAURI_BUILD,$(BUNDLES_ALL))

appimage:
	$(call TAURI_BUILD,$(BUNDLES_APPIMAGE))

deb:
	$(call TAURI_BUILD,$(BUNDLES_DEB))

rpm:
	$(call TAURI_BUILD,$(BUNDLES_RPM))

# remove the built bundles (works even if they are still owned by root)
clean-bundles:
	docker compose run --rm ereader sh -c \
		"rm -rf /srv/src-tauri/target/release/bundle"

# ── GitHub release ─────────────────────────────────────────────────────────
# The version is taken from ereader/src-tauri/tauri.conf.json ("version").
# Requires the GitHub CLI (gh) with a logged-in account.
#
# Create the release (tag v<version>, notes generated from the commits):
#     make release-create
# Upload the built bundles (AppImage, deb, rpm) to an existing release:
#     make release-upload
# Both at once:
#     make release

TAURI_CONF := ereader/src-tauri/tauri.conf.json
VERSION := $(shell sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' $(TAURI_CONF) | head -1)
RELEASE_TAG := v$(VERSION)
# assets produced by `make linux-release`
RELEASE_ASSETS := ereader/src-tauri/target/release/bundle/appimage/ereader_$(VERSION)_amd64.AppImage \
                  ereader/src-tauri/target/release/bundle/deb/ereader_$(VERSION)_amd64.deb \
                  ereader/src-tauri/target/release/bundle/rpm/ereader-$(VERSION)-1.x86_64.rpm
# optional: the Android APK from `make android-release`
RELEASE_APK := ereader/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk

# tag the current commit and push the tag
release-tag:
	@test -n "$(VERSION)" || { echo "version not found in $(TAURI_CONF)"; exit 1; }
	@if git rev-parse -q --verify "refs/tags/$(RELEASE_TAG)" >/dev/null; then \
		echo "tag $(RELEASE_TAG) already exists locally"; \
	else \
		git tag -a "$(RELEASE_TAG)" -m "EReader $(VERSION)"; \
		echo "created tag $(RELEASE_TAG)"; \
	fi
	git push origin "$(RELEASE_TAG)"

# print the version taken from the tauri config
version:
	@echo $(VERSION)

# create the GitHub release for the current version (notes from the commits)
release-create:
	@test -n "$(VERSION)" || { echo "version not found in $(TAURI_CONF)"; exit 1; }
	@$(MAKE) --no-print-directory release-tag
	@if gh release view "$(RELEASE_TAG)" >/dev/null 2>&1; then \
		echo "release $(RELEASE_TAG) already exists — use 'make release-upload'"; \
	else \
		gh release create "$(RELEASE_TAG)" \
			--title "EReader $(VERSION)" \
			--generate-notes \
			--verify-tag; \
	fi

# upload the built bundles (AppImage, deb, rpm) and, if present, the APK
release-upload:
	@test -n "$(VERSION)" || { echo "version not found in $(TAURI_CONF)"; exit 1; }
	@missing=; for f in $(RELEASE_ASSETS); do \
		[ -f "$$f" ] || missing="$$missing $$f"; \
	done; \
	if [ -n "$$missing" ]; then \
		echo "missing bundles:$$missing — run 'make linux-release' first"; exit 1; \
	fi
	@assets="$(RELEASE_ASSETS)"; \
	if [ -f "$(RELEASE_APK)" ]; then assets="$$assets $(RELEASE_APK)"; fi; \
	echo "uploading: $$assets"; \
	gh release upload "$(RELEASE_TAG)" $$assets --clobber

# create the release and upload the bundles in one go
release: release-create release-upload
