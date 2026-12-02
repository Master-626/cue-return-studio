# Cue Return Studio

**Send a cue for repair. Bring it back to the same samples.** [中文](README.zh-CN.md) · [Project home & recording](https://master-626.github.io/cue-return-studio/) · [Download](https://github.com/Master-626/cue-return-studio/releases/tag/v0.1.0)

![Actual Cue Return Studio workspace with the original stereo percussion session](docs/media/cover.png)

An editor asks a colleague to repair two beats from a long recording. Both labels say *Backbeat*. The colleague needs a little sound on either side, but that surrounding audio must not go back into the master. Cue Return Studio issues workprints with unambiguous cue IDs and handles, compares the returns, and writes only the approved core sample frames into a **new** master. An inverse patch can restore the original bytes even when the original master is not available.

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

### What is, and is not, being proved

A cue is identified by its stable position in this exchange, not its display title. Comparing PCM frames protects placement, format and coverage; it does not judge artistic quality or remove noise. Listen at edit boundaries: this product **does not** crossfade, stretch, resample, loudness-match or realign a poorly timed performance. Wrong format or duration is a decision blocker. Equal duration alone does not prove the editor returned the right sound.

The supported master is classic little-endian RIFF/WAVE integer PCM (16/24-bit, one or two channels). The writer alters only selected interleaved data bytes; ancillary RIFF chunks, odd-byte padding and all untouched frames from the master survive. The inverse proves reconstruction with hashes. Unsupported containers are refused, not silently transcoded.

### Why a separate handoff?

[An Audacity user](https://forum.audacityteam.org/t/saving-clips-to-separate-files/46382) describes extracting named effects from long recordings. [REAPER already supports item copies in an external editor](https://dlx.reaper.fm/userguide/html/); [iZotope documents the backup risk in a destructive external-edit workflow](https://support.izotope.com/hc/en-us/articles/47669779417357-How-to-use-RX-with-Cockos-Reaper). This tool is for **two-party file delivery**: portable identities and source addresses, a separate acceptance step and reversible partial return. It is not a replacement for a DAW or repair plug-in.

MIT licensed. All public audio is original synthesized percussion, not recorded speech, a third-party sample or a commercial library. Development and documentation were AI-assisted. Project previews and recordings use the actual application.
