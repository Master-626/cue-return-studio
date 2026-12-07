# Cue return protocol · v1

A **frame** is one simultaneous sample from every channel. On a 48 kHz stereo
16-bit master, one second is 48,000 frames, not 96,000, and each frame is four
interleaved bytes. Every cue and patch interval below uses zero-based frames
and an **exclusive end**. The transport contains PCM audio, not a DAW project.

## 1. Sender: identify what may change

**WAV profile.** One little-endian RIFF/WAVE file, a single PCM fmt chunk
(format code 1) before a single nonempty data chunk, 1 or 2 channels, signed
16- or 24-bit integer samples, and an integer rate of 1–768,000 Hz. The block
alignment, byte rate, full RIFF extent, chunk extents and whole-frame length
must agree. The fmt chunk is 16 bytes or 18 bytes with zero extension length.
The parser will not reinterpret RF64, RIFX, WAVL/SLNT, extensible PCM, float,
compressed, multichannel, split-data or truncated input. Other top-level
non-audio chunks and their odd-size pad bytes are retained from the master.

**Labels.** UTF-8 plain text; exactly three tab-separated columns per nonblank
line: decimal start seconds, decimal end seconds, display label. An initial
BOM and CRLF/LF/CR line endings are accepted. A time has 1–15 digits before
the optional decimal point and 1–30 fractional digits if present. Negative
values, exponents, point labels and spectral label continuations are not
accepted. A label is nonempty, free of control characters and at most 1,024
JavaScript UTF-16 code units; the label document limit is 4,000,000 code units.

Convert each decimal boundary to its nearest **integer frame**, using exact
integer arithmetic; an exact half rounds **up**. For example, 0.0000625 s at
8 kHz is 0.5 frame and maps to frame 1. An exact time past the master end is
rejected *before* rounding. After rounding each core must be nonempty with
end > start and must not overlap any other core. Adjacent cores are fine.
Pre/post handles are nonnegative integer **frames** (default zero), clipped
at the start/end of the master; overlapping *handles* are permitted. The
exchange preflights their combined storage, including repeated context.

**Identity.** IDs C001, C002, ... follow nonblank input-line order, not time
sort or label spelling. IDs are meaningful only in the matching exchange.
Duplicate display labels are legitimate. The sent ZIP contains:

- **exchange.json** — schema cue-return/exchange/1; format (sampleRate,
  channels, bits, blockAlign), master hash/size/frame count, requested handle
  sizes, cues, exchangeId.
- **clips/Cnnn.wav** — a plain PCM workprint for one cue. Per-cue metadata
  records id, label, start/end, actual pre/post, clipStart/clipEnd, file and
  clipSha256. Clip data are copied from the master; the workprint uses a
  minimal WAV header, **not** the original ancillary metadata.
- SHA-256 binds the **entire** original master file, including metadata, and
  each issued workprint. exchangeId hashes the recursively key-sorted manifest
  body without the ID. These hashes detect drift; they do not authenticate the
  artist or prove that a clip is appropriate.

ZIP transport is classic single-volume **STORE** (no compression, encryption,
ZIP64, data descriptors or archive comments), capped at 256 MiB and 4,096
members. An exchange contains one manifest and at most 4,095 workprints.
Archives are read in memory with local/central-header and CRC checks; use
fewer or shorter regions/handles for large sessions. This format does not
promise support for every ZIP written by third-party editors.

## 2. Recipient: deliver and review

Return the issued filenames without changing rate, channels, width or total
frame count (including handles). Return individual WAVs, the supported ZIP
layout, or a CLI directory with flat Cnnn.wav files or a clips/ subdirectory.
In the ZIP, use clips/Cnnn.wav member names. A returned exchange.json is
optional, but must match the issued manifest exactly if included. Unknown or
duplicate members, including returned names not issued for this exchange,
are not silently ignored. The CLI rejects symlinked return directories/files.

The review returns cue-return/review/1 JSON with exchangeId, per-cue rows and
approvalId. Each row names the cue, source core/handles, expected and actual
formats/frame counts, whole returned WAV hash, status, reasons and eligibility.
The comparison counts a frame once if **any channel byte** changes. First
and last changed core frame, when present, are **relative to the core**, not
absolute master positions.

|Status|Decision|
|---|---|
|MISSING|No returned WAV. The cue cannot be approved.|
|INVALID|Unreadable or wrong format/length. Correct the return and review again.|
|UNCHANGED|No changed PCM. Metadata-only edits do not make a cue eligible.|
|HANDLES_ONLY|Changes occur only outside the core. Nothing to commit.|
|EDITED|At least one changed core frame. Eligible, not automatically selected.|
|EDITED_WITH_HANDLE_CHANGES|Eligible core edit; all handle edits will be discarded.|

A bad cue file does not prevent **other eligible cues** from being selected.
An invalid exchange or unrecognized return filename is a packet error. A
successful review command writes diagnostics; it does not mean every cue is
eligible. Even a same-length, correctly formatted file might contain the
wrong performance: audition the content and the seam before approval.

The CLI optionally accepts `review --require-eligible C001,C002`. It validates
distinct, nonempty IDs against this exchange, then writes the same review JSON
and stdout summary as an ordinary review. If any requested cue is ineligible,
it prints the blocked IDs/statuses to stderr and exits 3 **after** saving the
report; eligible requested cues exit 0 even if other cues are blocked. Input,
option, or output errors exit 2, including unknown IDs or an existing output.
Without this option, review keeps its original exit behavior. This check does
not select or approve cues, and does not change any v1 file schema.

## 3. Apply and undo

Apply requires the unchanged master bytes, issued exchange, the **same
return set**, exact review report and at least one distinct eligible cue ID.
Before writing, it recomputes the report (including hashes for all returned
cues), verifies the master hash and checks every issued workprint's PCM against
its source span. A change even to the master metadata or an unselected return
requires a new review. No stretching, matching by label text, crossfade or
resampling occurs.

The new directory contains **repaired.wav**, **undo.zip** and **receipt.json**.
The new WAV starts as an exact copy of the original; only the selected core
PCM byte intervals are replaced. Nothing in the headers, unaffected samples,
other RIFF chunks or padding is re-encoded. With the public 48 kHz fixture,
approving C001 affects only [48,000, 96,000); the adjacent 6,000-frame handles
are not eligible for replacement.

The inverse ZIP contains **patch.json** (schema cue-return/patch/1) and
**original/Cnnn.pcm** for each approved span. Each span names id, start, end,
file, oldSha256 and newSha256. The receipt binds the work to the source,
repaired file, exchange and approval hashes. It is not an audio signature.
To undo, provide only the **exact repaired.wav** and **undo.zip**. The engine
checks the repaired file, each before/after PCM span and the final old-file
hash. If the repaired version was later processed, an inverse is the wrong
tool: locate the matching version or use your backup. There is no approximate
restoration mode.

## Practical failure recovery

- File names/format changed: correct the return, regenerate review.json, and
  explicitly reselect the desired cue IDs. Never hand-edit report hashes.
- Destination exists: compare the prior receipt or choose a new name. Input
  files are not updated in place. For CLI writes, the destination's parent must
  exist and allow hard links. The CLI stages beside it and creates fresh
  no-clobber links; receipt.json is written last. After a hard process kill,
  an incomplete directory without a receipt is not a complete delivery.
- Verification: run `npm run lint`, `npm test`, and `npm run build` with Node
  22+. All Node PCM and CLI checks run offline without an external decoder.
  If FFmpeg is absent, only its two named decoder subtests are skipped. Set
  `CUE_REQUIRE_FFMPEG=1` and provide FFmpeg on PATH or via `FFMPEG` to require
  them; the independent-oracle CI job does this and fails if decoding cannot
  run. The CLI fixture tests a one-frame-short return and removes the source
  and exchange before undo. Keep inverse packets private: they contain the
  original audio of every selected core, not just numerical differences.
