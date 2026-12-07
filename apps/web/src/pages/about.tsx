import { Link } from 'react-router'

import { ChevronLeft } from '@/components/icons'

export function AboutPage() {
  return (
    <div className="flex flex-col gap-5 text-sm leading-7">
      <div className="flex items-center gap-2">
        <Link to="/settings" aria-label="返回" className="grid size-8 place-items-center rounded-full hover:bg-accent">
          <ChevronLeft className="size-5" />
        </Link>
        <h1 className="text-lg font-semibold tracking-tight">关于与许可</h1>
      </div>

      <p>合成在这台机器上完成，内容和录音都不出门。</p>

      <section className="grid gap-1.5">
        <h2 className="font-medium">声音引擎</h2>
        <p className="text-muted-foreground">
          合成引擎是 Breeze-TTS-2.cpp（Apache-2.0）。MP3 编码用的 shine 是 LGPL-2.1，静态链接在引擎里，源码和构建脚本在仓库里，可以重编。转码用的 FFmpeg 是自编的 LGPL 版本。
        </p>
      </section>

      <section className="grid gap-1.5">
        <h2 className="font-medium">声音模型</h2>
        <p className="text-muted-foreground">
          权重使用 BreezeBlue 研究与非商用许可。自己玩没问题；对外商用之前，要另外确认授权或换成允许商用的模型。
        </p>
      </section>

      <section className="grid gap-1.5">
        <h2 className="font-medium">参考录音</h2>
        <p className="text-muted-foreground">克隆别人声音之前，确认对方同意用在这个用途上。</p>
      </section>

      <p className="text-xs text-muted-foreground">界面图标来自 MIT 许可下的 kubai 图标库，应用图标是手绘的。完整清单在仓库的 THIRD-PARTY.md。</p>
    </div>
  )
}
