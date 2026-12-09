# Cue Return Studio

**Send a cue for repair. Bring it back to the same samples.** [中文](README.zh-CN.md) · [Project home & recording](https://master-626.github.io/cue-return-studio/) · [Download](https://github.com/Master-626/cue-return-studio/releases/tag/v0.1.0)

![Actual Cue Return Studio workspace with the original stereo percussion session](docs/media/cover.png)

An editor asks a colleague to repair two beats from a long recording. Both labels say *Backbeat*. The colleague needs a little sound on either side, but that surrounding audio must not go back into the master. Cue Return Studio issues workprints with unambiguous cue IDs and handles, compares the returns, and writes only the approved core sample frames into a **new** master. An inverse patch can restore the original bytes even when the original master is not available.

Use the local browser studio to audition and approve repairs, or the CLI to automate file handoffs. Both use the same frame-exact engine, run offline, and have **no npm dependencies**. You need **Node.js 22+**; the browser studio also needs a modern browser. Open the URL printed by the local server instead of opening its HTML directly.

### Listen first

1. Download and unpack the **studio ZIP**. With **Node.js 22+** installed, run `node serve.mjs`. Open the printed loopback URL. No npm install, login or upload is required; this app uses browser file inputs and Web Audio.
2. Load the built-in demonstration. Its two region labels share a name but occupy different sample ranges. Compare the original and returned cues, audition the change, and inspect changes in the **core** separately from those in the **handles**.
3. Approve just the first return. Save the repaired WAV and inverse ZIP. Use Restore with those two files to recover the original WAV. A wrong-length return is also included so you can see what is refused.
4. With your own audio, select the master WAV and tab-separated Audacity region labels, choose the number of pre/post handle frames and issue an exchange. Give the exported `clips/C001.wav` etc. to the repair editor. Preserve filename, sample rate, channels, width and exact frame count; do not normalize or re-render the master unless that is the intended change.

[Real browser walkthrough](https://master-626.github.io/cue-return-studio/media/walkthrough.mp4) · [View the workspace](docs/media/review.png) · [Example inputs](examples/) · [Format, limits and recovery](docs/PROTOCOL.md)

### A complete file-based run

From the extracted studio or source kit (new filenames and directories):

```bash
node bin/cue-return.mjs send --master examples/session.wav --labels examples/regions.txt --pre-frames 6000 --post-frames 6000 --out exchange.zip
node bin/cue-return.mjs review --exchange exchange.zip --returns examples/returns-ready.zip --out review.json
node bin/cue-return.mjs apply --master examples/session.wav --exchange exchange.zip --returns examples/returns-ready.zip --review review.json --select C001 --out version-b
node bin/cue-return.mjs undo --audio version-b/repaired.wav --patch version-b/undo.zip --out restored.wav
```

The delivery includes both individual returned WAVs and an exchange-format ZIP. For real work, pass a returned **directory** to `--returns`, or select individual WAVs in the studio. Use a fresh review if return bytes change. Existing outputs are not replaced. In the six-second example at 48 kHz, the first core is frames **48,000–95,999 inclusive**; neither handle nor the other Backbeat belongs to that approval.

The destination's parent directory must already exist and support hard links. Run `node bin/cue-return.mjs --help` for the complete CLI syntax. Returned ZIPs must use the supported, uncompressed **STORE** format; a folder of WAVs avoids third-party ZIP compatibility issues.

### Check specific cues in a script

Use the optional `--require-eligible` list when a script should continue only after particular cues contain valid core edits:

```bash
node bin/cue-return.mjs review --exchange exchange.zip --returns examples/returns-ready.zip --require-eligible C001,C002 --out ready-review.json
```

The command saves the **same review JSON** used by `apply` and keeps its normal JSON summary on stdout. If a requested cue is missing, invalid, unchanged, or has only handle edits, it writes a diagnostic to stderr and exits **3**. Other cues do not affect this check. The option checks eligibility; you still choose which cues to approve with `apply --select`.

| Exit code | Meaning |
| --- | --- |
| `0` | Command succeeded. An ordinary review may still contain blocked cues; with `--require-eligible`, every requested cue is eligible. |
| `2` | Input, option, validation, or output error. Unknown, duplicate, or empty required IDs are rejected before writing a report. |
| `3` | Review was saved successfully, but at least one explicitly required cue is not eligible. |

Use a fresh report filename for each review. An existing destination is an error (`2`), even if a required cue would otherwise be blocked.

### What is, and is not, being proved

A cue is identified by its stable position in this exchange, not its display title. Comparing PCM frames protects placement, format and coverage; it does not judge artistic quality or remove noise. Listen at edit boundaries: this product **does not** crossfade, stretch, resample, loudness-match or realign a poorly timed performance. Wrong format or duration is a decision blocker. Equal duration alone does not prove the editor returned the right sound.

The supported master is classic little-endian RIFF/WAVE integer PCM (16/24-bit, one or two channels). The writer alters only selected interleaved data bytes; ancillary RIFF chunks, odd-byte padding and all untouched frames from the master survive. The inverse proves reconstruction with hashes. Unsupported containers are refused, not silently transcoded.

The studio limits individual files and each returned-file batch to **96 MiB**. The shared ZIP transport is capped at **256 MiB / 4,096 members** (up to 4,095 cues plus the manifest); handles count toward that size. See the [protocol](docs/PROTOCOL.md) for exact input limits and recovery rules. Keep the repaired WAV and its inverse together: the inverse contains original audio from the approved cores and requires the exact repaired file.

### Develop and verify

From a source checkout or the studio release kit, run these commands with Node.js 22+ on Linux, macOS, or Windows. No install step or network access is needed:

```bash
npm run lint
npm test
npm run build
```

- **Lint** checks JavaScript syntax, JSON, literal relative module imports, and unresolved merge-conflict markers with Node's built-in tools.
- **Tests** use `node:test` and independent PCM fixtures. They cover cue boundaries, format rejection, partial application, byte-exact undo, ZIP integrity and filename identity, CLI output protection, and eligibility checks. All Node checks run without FFmpeg. When FFmpeg is absent, only its two separately named decoder checks are explicitly skipped; an installed but broken decoder fails.
- **Build** validates and copies the browser/CLI runtime and existing examples into `dist/studio/`, with a deterministic SHA-256 manifest. Run `node dist/studio/serve.mjs` or `node dist/studio/bin/cue-return.mjs --help`. Rebuilding replaces only an unchanged previous build; move the output directory first if you have edited its contents. The minimal runtime output is launched directly with Node and does not include development scripts.

To require the independent FFmpeg oracle, put `ffmpeg` on `PATH` (or set `FFMPEG` to its executable) and set `CUE_REQUIRE_FFMPEG=1` before `npm test`. For example, use `CUE_REQUIRE_FFMPEG=1 npm test` in Bash, or `$env:CUE_REQUIRE_FFMPEG='1'; npm test` in PowerShell. This mode fails if the decoder is unavailable.

GitHub Actions runs the npm lint/test/build checks on **Node 22, Ubuntu and Windows**, on pushes to `main` / `v*` tags and pull requests. The existing FFmpeg oracle, reproducible release-kit checks, and real-browser acceptance jobs remain in place. The FFmpeg job requires the decoder explicitly. Full release ZIPs still use `python3 scripts/package.py --out dist/release` and require every file in `release-files.txt`, including the original documentation media; a source-only attachment with those visuals omitted can run the npm checks and runtime build but cannot recreate the complete release kits.

### Why a separate handoff?

[An Audacity user](https://forum.audacityteam.org/t/saving-clips-to-separate-files/46382) describes extracting named effects from long recordings. [REAPER already supports item copies in an external editor](https://dlx.reaper.fm/userguide/html/); [iZotope documents the backup risk in a destructive external-edit workflow](https://support.izotope.com/hc/en-us/articles/47669779417357-How-to-use-RX-with-Cockos-Reaper). This tool is for **two-party file delivery**: portable identities and source addresses, a separate acceptance step and reversible partial return. It is not a replacement for a DAW or repair plug-in.

MIT licensed. All public audio is original synthesized percussion, not recorded speech, a third-party sample or a commercial library. Development and documentation were AI-assisted. Project previews and recordings use the actual application.

### 中文简介

Cue Return Studio 是无需上传、无需 npm 依赖的本地音频修订交接工具。它按稳定的片段 ID 导出带前后余量的 WAV，核对回片格式、帧数和改动范围，仅将批准的核心区间写入新母带，并用逆补丁逐字节恢复原件。支持 Node.js 22+、16/24 位单声道或双声道 PCM WAV。

新增 `review --require-eligible C001,C002`：保存原格式审阅报告后，若指定片段不可批准则返回退出码 `3`，便于脚本判断；未提供该选项时保留原有行为。运行 `npm run lint`、`npm test`、`npm run build` 可离线检查和构建。没有 FFmpeg 时只跳过两个独立解码校验，核心与 CLI 测试照常运行。完整说明见 [中文文档](README.zh-CN.md)。
