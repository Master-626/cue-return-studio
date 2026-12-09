# Cue Return Studio · 音频修订回片台

[English](README.md) · [主页与实录](https://master-626.github.io/cue-return-studio/) · [下载](https://github.com/Master-626/cue-return-studio/releases/tag/v0.1.0)

![真实的音频修订工作台](docs/media/cover.png)

母带里有两个都叫“Backbeat”的标记，修音师需要听前后几拍，但交回来的版本不能把邻段一起改掉。这个工具把每段命名为独立 ID，交付带前后余量的工作 WAV。收回后可试听、核对帧数和变化范围，只把**获批核心区间**写到新母带。保留修订版和逆补丁，即可不依赖原件逐字节恢复原母带。

### 先用原创示例试一次

1. 解压 studio ZIP（不是在线账号服务），准备 Node.js 22+，运行 `node serve.mjs`，打开终端打印的本机地址。不需要 npm install。音频由本机浏览器处理。
2. 在界面加载演示：两段同名打击乐，对应不同地址。比较原版和回片的声音、波形、核心与余量，选择只批准 C001。该段在 48 kHz 母带上是第 **48,000 至 95,999 帧**，前后各带 6,000 帧供试听。
3. 导出新的 WAV 和逆补丁。在恢复功能中只提供这两件文件，原始 WAV 的 SHA-256 应与复原版本一致。也可载入故障示例：第二段短一帧，不能批准。
4. 换真实素材时选择母带、Audacity 导出的区域标签和余量帧数。把导出包中的 `clips/C001.wav` 等交给对方，保持文件名、采样率、通道数、位深及精确长度；界面可直接接收单个回片 WAV。不要按可能重名的显示标题配对。

### 后台复算

```bash
node bin/cue-return.mjs send --master examples/session.wav --labels examples/regions.txt --pre-frames 6000 --post-frames 6000 --out exchange.zip
node bin/cue-return.mjs review --exchange exchange.zip --returns examples/returns-ready.zip --out review.json
node bin/cue-return.mjs apply --master examples/session.wav --exchange exchange.zip --returns examples/returns-ready.zip --review review.json --select C001 --out version-b
node bin/cue-return.mjs undo --audio version-b/repaired.wav --patch version-b/undo.zip --out restored.wav
```

每次使用新的输出名。回片变了就重新审阅；缺失或格式不对的回片不能默认通过。CLI 的 returns 也可指向回片目录，无需第三方手工编写清单。两种余量只用于交流上下文，**不回写**。

输出父目录必须已存在并支持硬链接；运行 `node bin/cue-return.mjs --help` 可查看完整参数。回片 ZIP 只支持协议规定的不压缩 STORE 格式，也可直接使用 WAV 文件夹。

### 在脚本中检查指定片段

```bash
node bin/cue-return.mjs review --exchange exchange.zip --returns examples/returns-ready.zip --require-eligible C001,C002 --out ready-review.json
```

可选参数 `--require-eligible` 接收逗号分隔的片段 ID。它保存与原来完全相同、可交给 `apply` 的审阅 JSON，stdout 仍输出原格式摘要。若指定片段缺失、无效、未改动或仅改了余量，则向 stderr 输出原因，并在报告写入成功后返回退出码 `3`；其他片段不影响此次检查。此参数仅检查是否可批准，实际批准仍由 `apply --select` 指定。

退出码 `0` 表示命令成功；未指定该参数的普通审阅仍可能包含不可批准的片段。退出码 `2` 表示输入、参数或写入错误，包括未知、重复或空的 ID；这些 ID 错误不会写入报告。输出已存在时也返回 `2` 并保留原文件。

### 开发与离线验证

源码目录或 studio 发布包中，使用 Node.js 22+ 执行以下命令，无需安装 npm 依赖或联网：

```bash
npm run lint
npm test
npm run build
```

lint 检查 JavaScript 语法、JSON、相对模块导入和未解决的合并标记。测试使用 `node:test`，覆盖 PCM、CLI 往返恢复、文件名、错误输入和上述新参数。没有 FFmpeg 时仅明确跳过两个独立解码子测试，核心与 CLI 测试始终执行；已安装但损坏的解码器会导致失败。

需要强制运行 FFmpeg 校验时，将 `ffmpeg` 放入 PATH（或用 `FFMPEG` 指定可执行文件），并设置 `CUE_REQUIRE_FFMPEG=1`。Bash 可运行 `CUE_REQUIRE_FFMPEG=1 npm test`；PowerShell 可运行 `$env:CUE_REQUIRE_FFMPEG='1'; npm test`。CI 的独立音频校验已强制启用此模式；新增的 Node 22 Ubuntu/Windows 作业执行 lint、test 和 build，原有浏览器与发布包验收保留。

构建会将运行所需的文件和原有示例逐字节复制到 `dist/studio/` 并写入 SHA-256 清单，可用 `node dist/studio/serve.mjs` 启动，或运行 `node dist/studio/bin/cue-return.mjs --help`。此精简运行目录不含开发脚本；重建只覆盖未被改动的上次构建，若手动修改过请先移走该目录。完整发布包仍由 `python3 scripts/package.py --out dist/release` 生成，要求 `release-files.txt` 中的所有原始媒体齐全；删去展示图片/视频的源码附件可完成 npm 检查和运行构建，但不能重建完整发布包。

浏览器工作台限制单文件及每批回片总量为 96 MiB；ZIP 传输上限为 256 MiB、4,096 个成员（含清单，最多 4,095 个片段），前后余量也计入大小。请将修订 WAV 与对应逆补丁一起保存，逆补丁含已批准核心区间的原始音频，恢复时要求修订文件完全匹配。

支持经典小端 RIFF/WAVE、16/24 位整型 PCM、单/双声道。不改变编码头、原有非音频数据块、填充字节和未批准的样本；不自动修音、对齐、变速或交叉淡化。长度正确不等于内容合适，边界是否自然仍须试听。[协议及失败恢复](docs/PROTOCOL.md) · [真实演示录屏](https://master-626.github.io/cue-return-studio/media/walkthrough.mp4)。MIT 许可；公开示例是原创合成打击乐，不含真实人声或第三方音源。
