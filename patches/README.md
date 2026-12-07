# 补丁

引擎子模块钉在上游提交上，任何必须改 C++ 的地方放这里，`Dockerfile` 构建时自动 `git apply`，`scripts/engine-build.sh` 本地构建时也会打。

当前一个补丁：

- `0001-kept-outputs.patch`：每次生成把 wav 和 json sidecar 写进 `--outputs-dir`，返回 `X-Output-File`，客户端中途断开也留 `-partial.wav`，按条数和字节上限淘汰最旧的，外加 `GET/DELETE /v1/outputs`。忙碌和进度在 `/health` 里上游已经有了。原型来自上游开发时加过的服务端提交，这里是按当前上游重写的最小版本。

补丁对已经打过的树会跳过（构建脚本先试正打、再试反打校验），重复构建不会叠。
