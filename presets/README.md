# 自带声音

`.breeze` 是引擎的音色缓存，不是权重，几 KB 一个，跟模型版本绑定。网关首次启动时把它复制到声音目录，用户删掉后会在下次启动重新出现。

重新生成：对每个名字用设计模式说一段八九秒的话（`POST /v1/audio/speech`，`cfg_scale` 2 左右），再拿这段 wav 和逐字原文 `POST /v1/voices` 保存。设计用的描述在文件名里对应如下：

| 文件 | 设计描述 |
| --- | --- |
| `preset-warm-woman` | 温暖轻柔的年轻女声，语速偏慢 |
| `preset-clear-man` | 低沉沉稳的中年男声，吐字清楚 |
| `preset-young-girl` | 明亮轻快的少女，带一点笑意 |
| `preset-anchor` | 标准普通话女声，干净利落，像新闻播报 |
| `preset-storyteller` | 有磁性的男声，讲故事的口吻 |
