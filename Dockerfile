# syntax=docker/dockerfile:1
# BREEZE_BACKEND=vulkan builds the GPU engine, cpu drops Vulkan completely.
ARG BREEZE_BACKEND=vulkan

FROM node:22-trixie-slim AS engine
ARG BREEZE_BACKEND
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake ninja-build git glslang-tools glslc libvulkan-dev spirv-headers ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY upstream/Breeze-TTS-2.cpp ./
COPY patches ./patches
# the submodule's .git is a relative pointer into the host's object store
RUN rm -f .git && echo "engine backend: $BREEZE_BACKEND"
RUN for p in patches/*.patch; do \
      if git apply --check -v -p1 "$p"; then git apply -p1 "$p"; \
      elif git apply --reverse --check -v -p1 "$p"; then echo "already applied: $p"; \
      else echo "cannot apply $p"; exit 1; fi; \
    done \
 && cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release \
      -DBREEZE_VULKAN=$([ "$BREEZE_BACKEND" = "cpu" ] && echo OFF || echo ON) \
      -DBREEZE_BUILD_CLI=OFF -DBREEZE_BUILD_SHARED=OFF -DBUILD_SHARED_LIBS=OFF \
 && cmake --build build -j "$(nproc)" \
 && strip build/breeze-server

# LGPL-only ffmpeg: the distro build carries GPL parts, this one does not.
FROM node:22-trixie-slim AS ffmpeg
ARG FFMPEG_VERSION=7.1.1
ARG FFMPEG_SHA256=733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential nasm pkg-config libmp3lame-dev libopus-dev ca-certificates curl xz-utils \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL --retry 8 --retry-delay 2 --retry-all-errors "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" -o /tmp/ffmpeg.tar.xz \
 && echo "${FFMPEG_SHA256}  /tmp/ffmpeg.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/ffmpeg.tar.xz -C /tmp \
 && cd "/tmp/ffmpeg-${FFMPEG_VERSION}" \
 && ./configure --prefix=/opt/ffmpeg --disable-gpl --disable-nonfree --disable-doc --disable-debug \
      --disable-static --enable-shared --disable-everything --enable-ffmpeg --enable-ffprobe \
      --enable-protocol=file,pipe \
      --enable-demuxer=wav,mp3,mov,ogg,flac,aac,matroska,webm,w64,pcm_s16le \
      --enable-muxer=wav,mp3,ogg,flac,adts,ipod,null \
      --enable-decoder=pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8,alac,mp3,aac,opus,vorbis,flac \
      --enable-encoder=pcm_s16le,libmp3lame,libopus,flac,aac \
      --enable-filter=aresample,atempo,anull,volume,atrim \
      --enable-parser=aac,flac,mpegaudio,opus,vorbis \
      --enable-swresample --enable-avfilter \
      --enable-libmp3lame --enable-libopus \
 && make -j "$(nproc)" \
 && make install

FROM node:22-trixie-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/gateway/package.json apps/gateway/
COPY apps/web/package.json apps/web/
COPY fake-engine/package.json fake-engine/
RUN npm ci --no-audit --no-fund

FROM deps AS build
WORKDIR /app
COPY tsconfig.base.json eslint.config.js ./
COPY packages/shared packages/shared
COPY apps/gateway apps/gateway
COPY apps/web apps/web
RUN npm run build -w @breeze/shared -w @breeze/gateway -w @breeze/web

FROM node:22-trixie-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libgomp1 libvulkan1 mesa-vulkan-drivers libmp3lame0 libopus0 curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3740 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    WEB_DIR=/app/apps/web/dist \
    MODEL_PATH=/models/model.gguf \
    PRESETS_DIR=/app/presets
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/apps/gateway/dist ./apps/gateway/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY package.json package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/gateway/package.json apps/gateway/package.json
COPY presets ./presets
COPY --from=engine /src/build/breeze-server /usr/local/bin/breeze-server
COPY --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/ffprobe
COPY --from=ffmpeg /opt/ffmpeg/lib /opt/ffmpeg/lib
RUN echo "/opt/ffmpeg/lib" > /etc/ld.so.conf.d/ffmpeg.conf && ldconfig
RUN mkdir -p /data/voices /data/outputs
EXPOSE 3740
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3740/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/gateway/dist/server.js"]
