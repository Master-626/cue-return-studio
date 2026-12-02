# Studio field guide

Start the extracted kit with Node 22+ and `node serve.mjs`. The static launcher does not accept uploads; file loading, comparison and recovery run inside the local tab.

1. **Build handoff:** select supported PCM WAV and UTF-8 Audacity regions. Declare pre/post handles as whole frames; build and download the exchange. The resume form needs the matching source WAV and exchange ZIP.
2. **Review returns:** select a cue by its ID rather than its display title. Two waveform lanes show per-channel sample extrema; shaded ends are handles. Audition A/B with Core only or Include handles. Listening previews of 24-bit audio use 16-bit PCM for browser playback, while comparison and export preserve native bytes.
3. **Load return files:** open WAVs or a supported stored ZIP. Assign a renamed WAV explicitly to a cue. Each review clears previous approvals. Wrong format or frame count blocks approval. Only changed handles is not a core edit. The studio limits each selected file and the returned batch to 96 MiB.
4. **Approve** changed cores individually. Save the rendered WAV, inverse ZIP and receipt before closing the tab. Tab state is not persistent.
5. **Restore master:** provide the rendered WAV and its inverse ZIP only. A mismatched pair is rejected; a matched pair produces a new WAV with the original SHA-256.

## Reproduce the walkthrough

Install Playwright 1.55.0 and imageio-ffmpeg 0.6.0 in Python 3.11+, then issue these commands from the source root:

    python -m playwright install chromium
    python scripts/ui_acceptance.py
    python scripts/ui_acceptance.py --media docs/media
    python scripts/make_cover.py --out docs/media/cover.png
    python scripts/preview_audio.py
    python scripts/check_home.py

Set CUE_BROWSER_EXECUTABLE to use an installed Chromium-family browser. Recording also requires the Playwright FFmpeg payload. The script records an actual session in the browser viewport, encodes silent H.264 and independently decodes the MP4. The two homepage audio players use literal one-second PCM cores from the original and returned C001, not stock audio. The cover is composed from a real application screenshot. Media may vary by browser version; the acceptance criteria are frame behavior and artifact identity, not visual hashes of a fresh capture.
