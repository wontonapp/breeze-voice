# 第三方组件与许可

本仓库不含模型权重。下面按组件列出许可和来源；镜像里全部是宽松许可或 LGPL，没有 GPL/AGPL。

| 组件 | 用途 | 许可 | 来源与备注 |
| --- | --- | --- | --- |
| Breeze-TTS-2.cpp | 语音引擎 | Apache-2.0 | `upstream/` 子模块，保留上游 LICENSE |
| ggml | 张量后端 | MIT | 上游子模块内 `third_party/ggml` |
| shine | MP3 编码 | LGPL-2.1 | 上游子模块内 `third_party/shine`，静态链接进 `breeze-server`；构建脚本可从子模块重编重链 |
| FFmpeg | 上传转码、格式转换 | LGPL-2.1+ | 镜像里用 `Dockerfile` 的 ffmpeg 阶段从 ffmpeg.org 源码自编，`--disable-gpl --disable-nonfree`，独立可执行文件；动态链接下面两个库 |
| libmp3lame | MP3 编码 | LGPL-2.0+ | Debian `libmp3lame0` 运行库 |
| libopus | Opus 编解码 | BSD-3-Clause | Debian `libopus0` 运行库 |
| kubai-icons-react | 界面图标 | MIT | npm 包，版本在 `apps/web/package.json` |
| 应用图标 | `apps/web/public/icon.svg` | 本仓库 | 手绘 |
| 声音权重 | 模型 | BreezeBlue Research and Non-Commercial License | 不进仓库，需自行下载；商用前确认授权 |

参考录音请确认本人同意使用。
