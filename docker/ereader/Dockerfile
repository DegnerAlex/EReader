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

FROM ubuntu:24.04

RUN apt-get update && apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  pkg-config libudev-dev libasound2-dev libpcsclite-dev \
  cmake \
  git \
  # GTK/webview runtime: X11 connection diagnostics (xset) and the
  # session bus WebKitGTK expects.
  x11-xserver-utils \
  dbus \
  # GTK needs an XDG runtime dir owner-matched by the app user.
  libxkbcommon-x11-0

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y 
ENV PATH="/root/.cargo/bin:${PATH}"
RUN rustup update

RUN cargo install tauri-cli --version "^2.0.0" --locked && \
    cargo install create-tauri-app --locked

RUN apt-get install -y \
    libwayland-client0 \
    libwayland-egl1 \
    libwayland-cursor0

RUN apt-get install -y \
    clang \
    fuse3

RUN curl -sL https://deb.nodesource.com/setup_22.x | bash - && \
        apt-get install -y nodejs && \
        npm install --global --allow-scripts=pnpm pnpm

# ── GPU acceleration for on-device LLM inference ───────────────────────────
# Desktop: Vulkan serves NVIDIA/AMD/Intel with one backend (glslc compiles
# llama.cpp's Vulkan shaders; mesa-vulkan-drivers covers AMD/Intel, NVIDIA
# comes from the host driver via the nvidia container runtime).
# Android: OpenCL headers are enough at build time — Adreno/Mali GPUs ship
# their own libOpenCL on the device.
RUN apt-get install -y \
    libvulkan-dev \
    vulkan-tools \
    mesa-vulkan-drivers \
    ocl-icd-libopencl1 \
    opencl-headers \
    clinfo \
    mesa-opencl-icd

# glslc ships only with the LunarG SDK; pull just the binaries
RUN mkdir -p /opt/vulkansdk && \
    curl -sL https://sdk.lunarg.com/sdk/download/latest/linux/vulkan-sdk.tar.gz \
    | tar -xJ -C /opt/vulkansdk --wildcards "*/x86_64/bin/glslc" "*/x86_64/bin/vulkaninfo" && \
    ln -sf /opt/vulkansdk/*/x86_64/bin/glslc /usr/local/bin/glslc && \
    ln -sf /opt/vulkansdk/*/x86_64/bin/vulkaninfo /usr/local/bin/vulkaninfo && \
    glslc --version


# ── Android toolchain (Tauri 2 mobile builds) ───────────────────────────────
# JDK 17 for Gradle, plus unzip for the SDK cmdline-tools archive.
RUN apt-get install -y openjdk-17-jdk-headless unzip
# Android SDK: commandline tools are laid out as
# $ANDROID_HOME/cmdline-tools/latest so sdkmanager infers the SDK root.
ENV ANDROID_HOME=/opt/android-sdk
ENV JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
RUN mkdir -p ${ANDROID_HOME}/cmdline-tools && \
    curl -sLo /tmp/cmdline-tools.zip \
      https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip && \
    unzip -q /tmp/cmdline-tools.zip -d ${ANDROID_HOME}/cmdline-tools && \
    mv ${ANDROID_HOME}/cmdline-tools/cmdline-tools ${ANDROID_HOME}/cmdline-tools/latest && \
    rm /tmp/cmdline-tools.zip
ENV PATH="${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${PATH}"

# Accept licenses, then install what Tauri needs: platform tools, the Android
# platform Gradle compiles against, build tools and the NDK for Rust linking.
RUN yes | sdkmanager --licenses > /dev/null && \
    sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0" \
               "ndk;27.0.12077973"

ENV NDK_HOME=${ANDROID_HOME}/ndk/27.0.12077973
ENV PATH="${NDK_HOME}/toolchains/llvm/prebuilt/linux-x86_64/bin:${PATH}"

# Rust cross-compile targets for the four ABIs Tauri supports and cargo-ndk
# to drive the linker without hand-written config.
RUN rustup target add aarch64-linux-android armv7-linux-androideabi \
                      i686-linux-android x86_64-linux-android && \
    cargo install cargo-ndk --locked

# llama.cpp's Vulkan backend needs SPIRV-Headers with a CMake package config
# (find_package(SPIRV-Headers CONFIG REQUIRED)); the Debian spirv-headers
# package ships headers only. Install the upstream repo into /usr/local.
# Khronos Vulkan-Headers (with vulkan.hpp) go next to them: the Android NDK
# ships only the C headers, and llama-cpp-sys-2 requires VULKAN_INCLUDE_DIR
# to point at the C++ ones when cross-compiling the Vulkan backend.
# Kept last so it does not invalidate the Android SDK layers above.
RUN git clone --depth 1 https://github.com/KhronosGroup/SPIRV-Headers.git /tmp/spirv-headers && \
    cmake -S /tmp/spirv-headers -B /tmp/spirv-headers/build -DCMAKE_INSTALL_PREFIX=/usr/local && \
    cmake --install /tmp/spirv-headers/build && rm -rf /tmp/spirv-headers
RUN git clone --depth 1 https://github.com/KhronosGroup/Vulkan-Headers.git /tmp/vulkan-headers && \
    cmake -S /tmp/vulkan-headers -B /tmp/vulkan-headers/build -DCMAKE_INSTALL_PREFIX=/usr/local && \
    cmake --install /tmp/vulkan-headers/build && rm -rf /tmp/vulkan-headers
ENV VULKAN_INCLUDE_DIR=/usr/local/include
ENV SPIRV_HEADERS_DIR=/usr/local/share/cmake/SPIRV-Headers

# xdg-open for the opener plugin (selection menu → "Search"): with the host
# session bus mounted (see docker-compose.yaml) this opens the URL in the
# HOST's default browser instead of failing silently inside the container.
RUN apt-get update && apt-get install -y xdg-utils && rm -rf /var/lib/apt/lists/*

# Reading fonts: the AI panel answers in the languages of
# TRANSLATE_LANGUAGES, and DejaVu (the only base-image font family) cannot
# render Devanagari, CJK or the Arabic/Hebrew scripts — those answers showed
# up blank/tofu. fonts-noto-core covers Devanagari, Arabic, Hebrew, Thai and
# friends, fonts-noto-cjk covers Chinese, Japanese and Korean. Keep this
# layer late: everything above stays cacheable.
RUN apt-get update && apt-get install -y \
    fonts-noto-core \
    fonts-noto-cjk && \
    rm -rf /var/lib/apt/lists/*

