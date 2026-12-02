# Midnight Relay · the public session

Six seconds of original synthesized percussion. Kick, snare, hats and bell come from integer oscillators and seeded noise in `scripts/make-demo.mjs`: no recorded voices, sample packs, microphones or external media. Project contributors release this fixture under the same MIT license as the software.

- **session.wav** — 288,000 stereo sample frames, 48 kHz, little-endian signed PCM16. An odd-length RIFF JUNK chunk before the audio and LIST/INFO after it make accidental re-encoding visible. SHA-256: `dd35c81b83cbc4fa42ba95d1ab784904c7f577fe9040ae4727fa844a9b46dc8c`.
- **regions.txt** — two different Audacity regions both named *Backbeat*. Their end frames are exclusive. Issue them with **6,000 frames** on each side.
- **returns-ready.zip** — the two correct-length, deliberately modified workprints; individual copies are in `returns/ready/clips/`. Each complete workprint has 60,000 frames.
- **returns-fault.zip** — the same valid C001 plus C002 **one frame short**. The unpacked `returns/fault/clips/` directory contains only the deliberately incorrect C002. The fault is an input to test, not something to repair by padding.
- **oracle.json** — the expected frame ranges, changed-frame counts, format and SHA-256s computed by the fixture generator, independently of the product's edit/apply logic.

|ID|Core on master [start, end)|Change in the returned core|Changed core / handle frames|
|---|---:|---|---:|
|C001|48,000–96,000|Left/right amplitudes scaled to 45% / 65%, integer truncation|47,926 / 11,997|
|C002|144,000–192,000|Left takes original right; right takes negative original left|46,535 / 11,998|

Each handle also contains a deliberately added monitor tone. If only C001 is approved, that tone must **not** appear in the repaired master, and the complete second region must remain untouched.

## Recreate without touching these files

With Node.js 22+, run from the parent of this examples folder:

```sh
node scripts/make-demo.mjs --out regenerated-session
```

Compare the SHA-256 of the regenerated WAV to the value above, or compare every generated binary with its corresponding release member. Use an empty or new output directory; the generator refuses to replace existing files. The full source bundle includes the independent FFmpeg/CLI checks.
