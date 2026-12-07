# 声音工坊 · breeze-voice

把文字变成声音，也能用十秒录音克隆一个自己的声音。内置一个手机和桌面都能用的工作台，同时提供 OpenAI 形状的语音接口，其他应用或任何 OpenAI SDK 改个地址就能用。

引擎是 [Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp)（Apache-2.0）。本仓库在它前面加了一层薄网关：鉴权、转码、历史库、单端口 WebSocket 和显存让出，不改上游的推理代码。所有数据都在这台机器上，不出门。

## 三步用起来

1. 选一个声音，或者录十秒自己的。
2. 写要说的内容。
3. 点「生成并播放」，听、下载，历史里随时找回来。

工作台有亮色和暗色，手机竖屏排版，能装到桌面（PWA）。录自己的声音会显示一段固定的话，照着读就行，原文自动作为参考文稿。导航里的「实时」是边说边出的流式会话；创作页右上角的「转换声音」可以保留原录音的语气换一个人声。

| 手机 · 浅色 | 手机 · 深色 | 桌面 |
| --- | --- | --- |
| ![](docs/screenshots/home-light.png) | ![](docs/screenshots/home-dark.png) | ![](docs/screenshots/home-desktop-light.png) |

## 安装

需要一台带 Vulkan 的 Linux 和 Docker。核显、独显都行；纯 CPU 也能跑，只是慢。

**1. 拿权重。** 上游权重不在本仓库里，先下载（需要能访问 huggingface）再转成 GGUF：

```bash
mkdir -p models
huggingface-cli download BreezeBlue/Breeze-TTS-2 --local-dir ./Breeze-TTS-2
git clone --recursive https://github.com/HoppouAI/Breeze-TTS-2.cpp
mkdir -p ../models
cd Breeze-TTS-2.cpp
pip install -r scripts/requirements.txt
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build build -j
python scripts/convert_hf_to_gguf.py ../Breeze-TTS-2 -o ../models/breeze-tts-2-f16.gguf --dtype f16
./build/breeze-quantize ../models/breeze-tts-2-f16.gguf ../models/breeze-tts-2-q8_0.gguf q8_0
```

Q8_0 约 3.3 GB，显存约 4 GB；Q4_K 更小，声音略粗。

**2. 起服务。**

```bash
cp .env.example .env
# 两把 key 各生成一串填进 .env；留空或还是示例值时服务会拒绝启动
openssl rand -hex 24   # 填 BREEZE_API_KEYS
openssl rand -hex 24   # 填 BREEZE_INTERNAL_TOKEN
docker compose up -d
```

打开 `http://<这台机器的地址>:3740`，第一次填 `BREEZE_API_KEYS` 里的 key。

容器以 root 运行，只挂 `/dev/dri`。没有 Vulkan 或只想试一下，用 CPU 覆盖文件：

```bash
docker compose -f docker-compose.yml -f docker-compose.cpu.yml up -d
```

## 接入其他应用或 OpenAI SDK

工作台和其他应用用的是同一套接口。对方只需要：

- `base_url`：`http://<这台机器的地址>:3740/v1`
- `api_key`：`.env` 里的一把 key
- `model`：填什么都行，`breeze-tts-2` 比较清楚

OpenAI Python SDK：

```python
from openai import OpenAI

client = OpenAI(base_url="http://192.0.2.10:3740/v1", api_key="<key>")
with client.audio.speech.with_streaming_response.create(
    model="breeze-tts-2",
    voice="preset-warm-woman",
    input="晚上好，今天过得怎么样？",
    response_format="mp3",
) as response:
    response.stream_to_file("hello.mp3")
```

命令行：

```bash
curl http://192.0.2.10:3740/v1/audio/speech \
  -H "Authorization: Bearer <key>" \
  -H "Content-Type: application/json" \
  -d '{"model":"breeze-tts-2","voice":"preset-warm-woman","input":"晚上好。"}' \
  -o hello.mp3
```

`voice` 用 `/v1/voices` 里的编号；留空并给 `instructions` 就是按描述设计一个新音色。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/v1/audio/speech` | 生成语音。JSON（OpenAI 形状）或 multipart 都收；`response_format` 支持 mp3、wav、opus、aac、flac、pcm；`stream_format: "sse"` 走事件流；`speed` 0.5–2 |
| `POST` | `/v1/audio/convert` | 声音转换：multipart 的 `source` + `voice_id`（或 `ref_text` + `ref_audio`） |
| `GET` `POST` `PATCH` `DELETE` | `/v1/voices` | 音色列表、克隆注册（multipart `audio` + `ref_text` + `name`，m4a/mp3/wav 均可）、改描述、删除；自带预设不能删 |
| `GET` `DELETE` | `/v1/outputs` | 生成历史、按文案搜、按类型筛、删除 |
| `GET` | `/v1/outputs/:id/file` | 试听和下载，支持 `Range`、`format`、`speed` |
| `GET` | `/ws?token=<key>` | WebSocket 实时会话，与工作台「实时」同一套消息 |
| `GET` | `/health` | 引擎与队列状态 |
| `POST` | `/v1/system/gpu/unload` | 立刻把模型移出显存（会打断正在生成的一句） |
| `POST` | `/v1/system/gpu/load` | 提前把模型装回显存 |
| `POST` | `/internal/gpu/yield` | 给 `vram-dispatch` 之类调度器用，`X-Internal-Token` 鉴权，最多十秒释放显存 |

WebSocket 收 JSON 文本帧、发二进制 PCM（24 kHz、s16le、单声道）。发：`{"type":"start","voice_id":"..."}`、`{"type":"text","text":"..."}`、`{"type":"flush","text":"..."}`、`{"type":"instruction","instruction":"..."}`、`{"type":"cancel"}`、`{"type":"end"}`。收：`ready`、`started`、`speaking`、二进制音频、`cancelled`、`done`、`error`。

错误是 OpenAI 形状：

```json
{"error": {"message": "原因", "type": "invalid_request_error", "param": null, "code": null}}
```

## 显存怎么和别的服务共用

`.env` 的 `GPU_MODE` 两档：

- `cooperative`（默认）：引擎先不占显存，第一次请求才装；空闲 `IDLE_RELEASE_SEC` 秒自动移出。收到让出请求时，先打断正在生成的一句，最多 `YIELD_GRACE_SEC` 秒内把显存交出去；交不出来就重启引擎进程。
- `resident`：模型一直占着，首字最快。多卡或独占一张卡时用。

让出请求：

```bash
curl -X POST http://192.0.2.10:3740/internal/gpu/yield -H "X-Internal-Token: <内部令牌>"
```

`/internal/*` 只按 `INTERNAL_ALLOW` 放行来源，示例是回环、Docker 网段和局域网；公网来源不会只凭令牌自动放行。调度器在别处时只留它的 CIDR。反代对外只放 `/v1/*`、`/ws` 和页面，`/internal/*` 不要直接暴露。

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BREEZE_API_KEYS` | 必填 | 逗号分隔的 key，至少 12 字符 |
| `BREEZE_INTERNAL_TOKEN` | 必填 | 内部让出接口的令牌 |
| `INTERNAL_ALLOW` | 回环 | 逗号分隔的 CIDR；示例再带 Docker 和局域网 |
| `BREEZE_PORT` | `3740` | 宿主机端口 |
| `MODEL_FILE` | `./models/breeze-tts-2-q8_0.gguf` | 权重路径 |
| `GPU_MODE` | `cooperative` | `cooperative` 或 `resident` |
| `IDLE_RELEASE_SEC` | `300` | 空闲多久移出显存（`cooperative`） |
| `YIELD_GRACE_SEC` | `10` | 让出时最多等几秒 |
| `MAX_QUEUE` | `24` | 排队上限，超过返回 429 |
| `UPLOAD_MAX_BYTES` | `26214400` | 单段录音上限 |
| `OUTPUT_KEEP` | `200` | 历史最多留多少条 |
| `OUTPUT_MAX_BYTES` | `2147483648` | 历史音频总字节上限 |

完整注释在 `.env.example`。

麦克风在 iOS Safari 上要求 HTTPS。放到局域网时用带证书的反向代理，或先用上传文件。

## 开发

```bash
npm install
npm run typecheck && npm test
npm run dev:fake           # 假引擎，3750/3751，确定性音频
npm run dev:gateway        # 需要 MODEL_PATH 指向任意文件；ENGINE_BIN=node ENGINE_ARGS='["fake-engine/server.js"]'
npm run dev:web            # 5173，代理到 3740
```

网关测试用手写的假引擎跑契约，界面用 Playwright 连假引擎走一遍手机和桌面视口。

引擎源码是 `upstream/Breeze-TTS-2.cpp` 的子模块，钉在某个上游提交；必须改 C++ 的地方进 `patches/`，镜像构建时自动打。`scripts/engine-build.sh` 本地打补丁并编译 Vulkan 和 CPU 两个版本。

```
apps/gateway   鉴权、接口、队列、输出库、显存生命周期
apps/web       工作台（React + Tailwind，家族的视觉变量）
fake-engine    CI 与本地联调用的假引擎
patches        C++ 补丁
```

## 许可

- 本仓库代码：Apache-2.0（许可证文件待主仓库统一）。
- 上游 Breeze-TTS-2.cpp：Apache-2.0；ggml：MIT；[shine](https://github.com/toots/shine)：LGPL-2.1，静态链接进引擎可执行文件，源码在子模块里，可按 `scripts/engine-build.sh` 重编重链。
- 镜像里的 FFmpeg 是自编的 LGPL-only 版本（`--disable-gpl --disable-nonfree`），不装发行版 GPL 构建。
- 界面图标用 MIT 的 kubai 图标库，应用图标手绘。
- **权重**：BreezeBlue Research and Non-Commercial License，研究与非商用。商用前确认授权。
- 参考录音请确认本人同意。

完整清单见 [THIRD-PARTY.md](THIRD-PARTY.md)。本仓库不含任何权重。
