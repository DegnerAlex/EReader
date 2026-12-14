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

# ── variables ───────────────────────────────────────────────────────────────

# run a shell command inside the ereader container; the flags differ per
# caller (--no-deps skips the frontend dependency), so they are the first
# call argument
ERUN = docker compose run --rm $(1) ereader sh -c '$(2)'

# Release APKs for every ABI Tauri supports:
#   aarch64 (arm64-v8a), armv7 (armeabi-v7a), i686 (x86), x86_64
#
# The 64-bit ABIs (aarch64, x86_64) get the Vulkan GPU offload; the 32-bit
# ones are built CPU-only — llama.cpp's ggml-vulkan does not compile for
# 32-bit targets (the C++ Vulkan headers switch to
# VK_USE_64_BIT_PTR_DEFINES=0 there, which breaks the handle types). See
# src-tauri/Cargo.toml.
#
# Override the set from the command line, e.g.
#     make android-release ANDROID_TARGETS="--target aarch64"
ANDROID_TARGETS := --target aarch64 --target armv7 --target i686 --target x86_64

# bundler names as understood by `cargo tauri build --bundles`: every bundle
# type Tauri supports on Linux
BUNDLES_ALL := appimage,deb,rpm,pacman

# the container builds as root; chown the bundles back to the host user so
# they can be opened, moved and deleted from the host.
# single quotes: $HOST_UID must be expanded by the container shell, not the host
TAURI_BUILD = docker compose run --rm -e HOST_UID=$(shell id -u) \
	-e HOST_GID=$(shell id -g) ereader sh -c \
	'cargo tauri build --bundles $(1) && \
	 chown -R $$HOST_UID:$$HOST_GID /srv/src-tauri/target/release/bundle'

# build artifacts (inside the container, relative to /srv = ereader/)
#
# gen/android is a committed, hand-patched project: only the generated parts
# are listed here (the gradle caches, the build output and the files the
# tauri build script writes on every build).
CLEAN_BUILD_PATHS := \
	src-tauri/target \
	src-tauri/gen/schemas \
	src-tauri/gen/android/build \
	src-tauri/gen/android/.gradle \
	src-tauri/gen/android/.kotlin \
	src-tauri/gen/android/.tauri \
	src-tauri/gen/android/app/build \
	src-tauri/gen/android/app/src/main/jniLibs \
	src-tauri/gen/android/app/src/main/assets \
	src-tauri/gen/android/tauri.settings.gradle \
	src-tauri/gen/android/app/tauri.properties \
	src-tauri/gen/android/app/tauri.build.gradle.kts \
	src-tauri/gen/android/app/proguard-tauri.pro \
	dist \
	tests/e2e/artifacts \
	tests/e2e/test-results \
	tests/e2e/playwright-report \
	server.log \
	deps.log

# dependency trees (not needed for a rebuild from scratch, but slow to
# restore — hence the separate `clean-build` target)
CLEAN_DEPS_PATHS := node_modules

TAURI_CONF := ereader/src-tauri/tauri.conf.json
# the release version is parsed from the tauri config; GUARD_VERSION fails
# fast in every release target when it cannot be parsed
VERSION := $(shell sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' $(TAURI_CONF) | head -1)
RELEASE_TAG := v$(VERSION)
GUARD_VERSION = test -n "$(VERSION)" || { echo "version not found in $(TAURI_CONF)"; exit 1; }

# assets produced by `make linux-release`
RELEASE_ASSETS := ereader/src-tauri/target/release/bundle/appimage/ereader_$(VERSION)_amd64.AppImage \
                  ereader/src-tauri/target/release/bundle/deb/ereader_$(VERSION)_amd64.deb \
                  ereader/src-tauri/target/release/bundle/rpm/ereader-$(VERSION)-1.x86_64.rpm \
                  $(wildcard ereader/src-tauri/target/release/bundle/pacman/*.tar.*)
# optional Android artifacts from `make android-release`: the universal APK
# (all four ABIs packed inside — the build does not split per ABI) and the
# AAB (App Bundle) for the Google Play upload
RELEASE_APKS := $(sort $(wildcard ereader/src-tauri/gen/android/app/build/outputs/apk/*/release/app-*-release.apk))
RELEASE_AABS := $(wildcard ereader/src-tauri/gen/android/app/build/outputs/bundle/*/release/*.aab)

.PHONY: android-init android-release linux-release \
	clean clean-build clean-bundles docker-clean \
	release release-create release-upload release-tag version icons

# ── Android release ─────────────────────────────────────────────────────────
# Release build for Android, run inside the ereader container.
# The container provides the Android SDK/NDK, JDK 17, the Rust android
# targets and cargo-ndk (see docker/ereader/Dockerfile).
#
# First-time only: initialize the android project
#     make android-init
# Release build:
#     make android-release

android-init:
	$(call ERUN,,cargo tauri android init)

# GRADLE_OPTS keeps the Gradle daemon from OOMing (exit 137) on this box.
# The LLM model is NOT bundled: the app downloads it into its data dir on
# first start (see src-tauri/src/llm.rs).
android-release:
	docker compose run --rm ereader sh -c \
		"GRADLE_OPTS=-Xmx2g cargo tauri android build $(ANDROID_TARGETS)"

# single-ABI release builds (faster, useful while debugging one ABI); a
# misspelled ABI fails in `cargo tauri build`, not silently
android-release-%:
	$(MAKE) android-release ANDROID_TARGETS="--target $*"

# ── icons ───────────────────────────────────────────────────────────────────
# `cargo tauri icon` takes the square SVG source directly (400x400, artwork
# centered at ~56%). public/icon.svg is 5:4 and must NOT be used as the icon
# source — stretching it to a square crops the artwork.
#
#     make icons         # regenerate every platform icon from icon.svg

icons:
	$(call ERUN,--no-deps,cd /srv/src-tauri && cargo tauri icon icons/icon.svg)

# ── Linux release bundles ───────────────────────────────────────────────────
# Built inside the ereader container (Rust + Node toolchain, repo at /srv).
# The LLM model is NOT bundled: the app downloads it into its data dir on
# first start (see src-tauri/src/llm.rs).
#
# All bundles at once (AppImage, deb, rpm, pacman — every bundle type Tauri
# supports on Linux):
#     make linux-release
# A single bundle (same shape as the single-ABI android builds; a misspelled
# bundle name fails in `cargo tauri build`, not silently):
#     make linux-release-appimage
#     make linux-release-deb
#     make linux-release-rpm
#     make linux-release-pacman
#
# Output (ereader/src-tauri/target/release/bundle/):
#   appimage/ereader_<version>_amd64.AppImage
#   deb/ereader_<version>_amd64.deb
#   rpm/ereader-<version>-1.x86_64.rpm
#   pacman/ereader_<version>_x86_64.pkg.tar.<gz|zst>
#
# The bundle files are written by the container as root; the targets chown
# them back to the host user. To remove them:
#     make clean-bundles
#
# APPIMAGE_EXTRACT_AND_RUN=1 is set for the container (see
# docker-compose.yaml): linuxdeploy is itself an AppImage and cannot mount
# squashfs without FUSE.

linux-release:
	$(call TAURI_BUILD,$(BUNDLES_ALL))

linux-release-%:
	$(call TAURI_BUILD,$*)

# remove the built bundles from the host (the release targets chown them
# back to the host user; a sudo fallback covers root-owned leftovers)
clean-bundles:
	@rm -rf ereader/src-tauri/target/release/bundle || \
		{ echo "root-owned leftovers — retrying with sudo"; \
		  sudo rm -rf ereader/src-tauri/target/release/bundle; }
	@echo "cleaned: release bundles"

# ── clean ───────────────────────────────────────────────────────────────────
# Remove everything that is generated by a build, and nothing else:
# source code, the hand-patched gen/android project and the release keys
# (src-tauri/keystore.jks + keystore.properties) stay untouched.
#
#     make clean           # build artifacts + node_modules
#     make clean-build     # build artifacts only (keeps node_modules)
#
# The removal runs on the HOST — no container is needed to clean up.
# Container builds still write their files as root: when plain `rm` hits
# such a leftover it fails with "Permission denied" and the target retries
# the same paths once with sudo.
#
# After `make clean` the frontend dependencies are gone; restore them with
#     docker compose run --rm --no-deps frontend sh -c "cd /srv && pnpm install"

clean: clean-build
	@rm -rf $(CLEAN_DEPS_PATHS:%=ereader/%) || \
		{ echo "root-owned leftovers — retrying with sudo"; \
		  sudo rm -rf $(CLEAN_DEPS_PATHS:%=ereader/%); }
	@echo "cleaned: node_modules"
	@echo "restore the frontend dependencies with:"
	@echo "  docker compose run --rm --no-deps frontend sh -c \"cd /srv && pnpm install\""

clean-build:
	@rm -rf $(CLEAN_BUILD_PATHS:%=ereader/%) || \
		{ echo "root-owned leftovers — retrying with sudo"; \
		  sudo rm -rf $(CLEAN_BUILD_PATHS:%=ereader/%); }
	@echo "cleaned: build artifacts"

# ── docker ──────────────────────────────────────────────────────────────────
# Stop and remove ONLY the compose project's containers: the `frontend` and
# `ereader` services from docker-compose.yaml plus that project's own
# orphaned run-* containers (matched by the compose project label). Nothing
# outside the project is touched, and volumes (the cargo registry cache)
# are kept — use `docker compose down -v` by hand if you really want them
# gone.
#
#     make docker-clean

docker-clean:
	docker compose down --remove-orphans

# ── GitHub release ─────────────────────────────────────────────────────────
# Requires the GitHub CLI (gh) with a logged-in account.
#
# Create the release (tag v<version>, notes generated from the commits):
#     make release-create
# Upload the built bundles (AppImage, deb, rpm, pacman) to an existing
# release:
#     make release-upload
# Both at once:
#     make release

# tag the current commit and push the tag
release-tag:
	@$(GUARD_VERSION)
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
	@$(GUARD_VERSION)
	@$(MAKE) --no-print-directory release-tag
	@if gh release view "$(RELEASE_TAG)" >/dev/null 2>&1; then \
		echo "release $(RELEASE_TAG) already exists — use 'make release-upload'"; \
	else \
		gh release create "$(RELEASE_TAG)" \
			--title "EReader $(VERSION)" \
			--generate-notes \
			--verify-tag; \
	fi

# upload the built bundles (AppImage, deb, rpm, pacman) and, if present, the
# Android APKs (universal + per-ABI) and AAB
release-upload:
	@$(GUARD_VERSION)
	@missing=; for f in $(RELEASE_ASSETS); do \
		[ -f "$$f" ] || missing="$$missing $$f"; \
	done; \
	if [ -n "$$missing" ]; then \
		echo "missing bundles:$$missing — run 'make linux-release' first"; exit 1; \
	fi
	@assets="$(RELEASE_ASSETS)"; \
	for f in $(RELEASE_APKS) $(RELEASE_AABS); do \
		[ -f "$$f" ] && assets="$$assets $$f"; \
	done; \
	echo "uploading: $$assets"; \
	gh release upload "$(RELEASE_TAG)" $$assets --clobber

# create the release and upload the bundles in one go
release: release-create release-upload

