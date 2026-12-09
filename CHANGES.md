# Maintenance change set

## Suggested pull request title

Fix ZIP member identity and add opt-in review eligibility checks

## Suggested one-line repository description

Offline audio repair handoffs with frame-exact cue review, selective application, and byte-exact undo.

## Scope and compatibility

This patch adds one user-facing feature, fixes reproducible ZIP filename errors,
and makes the existing development checks usable without external dependencies.
The PCM engine, normal CLI commands, stdout summary shape, v1 JSON schemas, and
WAV/ZIP layouts remain compatible. Malformed Unicode names are now refused
instead of being silently changed. No npm dependencies were added; the supplied
repository has no package-lock.json, so none is introduced. All original binary
files are unchanged, and no binary file or generated build is included in the
changes ZIP.

Extract this changes archive into the repository root. Its entries are relative
to that root, with no wrapper directory. It contains only new/changed UTF-8 text
files, not a complete checkout.

## One new feature: an explicit review eligibility check

```bash
node bin/cue-return.mjs review --exchange exchange.zip --returns returned-files --require-eligible C001,C002 --out ready-review.json
```

The optional `--require-eligible` argument names distinct cue IDs. A review saves
its original JSON report and prints its normal JSON stdout summary, then:

- Exits 0 if every requested cue is eligible, regardless of other rows.
- Exits 3 if a requested cue is MISSING, INVALID, UNCHANGED, or HANDLES_ONLY;
  stderr identifies the blocked cues and the report remains available.
- Exits 2 for bad IDs/options/input or an output error. Unknown, duplicate, and
  empty required IDs fail before publishing a report. Existing output is never
  overwritten, and its error takes precedence over an eligibility result.

Without the option, ordinary review keeps its original behavior: successfully
writing diagnostics returns 0 even when some rows cannot be approved. Checking
eligibility does not approve or apply a cue. The saved report can still be used
by the existing `apply --select` command.

## Demonstrable bugs and failing cases

### 1. ZIP decoding changed a member's identity

The ZIP filename decoder used TextDecoder's default BOM handling. A name that
literally started with U+FEFF lost that character when decoded:

```js
const archive = encodeZip({"\uFEFFclips/C001.wav": Uint8Array.of(1)});
Object.keys(decodeZip(archive));
// Before: ["clips/C001.wav"]
// After:  ["\uFEFFclips/C001.wav"]
```

With valid edited WAV bytes, this let a misnamed return pass the core's strict
filename matching as C001. The decoder now preserves literal U+FEFF. A review
correctly rejects the misnamed return instead of assigning it to the cue.

### 2. ZIP encoding could produce an archive its decoder rejected

TextEncoder replaces an unpaired UTF-16 surrogate with U+FFFD. Validation compared
the original strings, missing the collision created during encoding:

```js
decodeZip(encodeZip({
  "\uD800.wav": Uint8Array.of(1),
  "\uFFFD.wav": Uint8Array.of(2),
}));
// Before: encoding succeeds, decoding throws "duplicate member".
// After: encoding immediately rejects the invalid surrogate name.
```

Filename validation now requires lossless UTF-8 round trips. Legitimate Unicode,
emoji, literal U+FFFD, and leading U+FEFF names are preserved. Existing case and
NFC-normalization collision checks still apply. The four added ZIP tests failed
in three places against the original implementation and all pass with the fix.

### 3. Node-only test runs required an undeclared external decoder

With `FFMPEG` pointing at a nonexistent executable, the original oracle test
file failed two tests. Its CLI round-trip test stopped immediately after send,
so review/apply/undo were not exercised in that environment.

Only the two FFmpeg-specific decoder checks are now optional, explicitly named
subtests. Independent Node PCM/full-file checks and the complete CLI round trip
always run. A missing decoder produces explicit skips locally. A broken
installed decoder fails. `CUE_REQUIRE_FFMPEG=1` also makes an absent decoder
fail, and the existing PCM acceptance CI job sets this variable.

## Development and CI

- `npm run lint`: dependency-free JavaScript syntax, JSON, UTF-8 text, relative
  static import, and unresolved merge-marker checks. Generated/cache/vendor
  directories are excluded.
- `npm test`: the existing `node:test` runner, with no shell-specific subprocess
  commands. New CLI cases use paths containing spaces and both ZIP/directory
  returns. They also feed the saved gated reports into the real apply command
  and compare every resulting WAV byte to independent expected data.
- `npm run build`: validates and copies 17 existing runtime files into
  `dist/studio/` with a deterministic hash manifest. It checks both source and
  assembled imports, required examples, and local page assets. Original media
  bytes are copied unchanged. It refuses to erase unmanaged or modified output.
- CI adds pull-request triggers and Node 22 Ubuntu/Windows lint/test/build jobs.
  Existing pinned action references, reproducible release checks, mandatory
  independent FFmpeg verification, and real-browser acceptance remain in place.
- The release member list is updated. The studio kit now carries the new
  tooling scripts and existing/new tests, so its package.json scripts resolve
  correctly after extraction. No release media entries were removed.

## Verification results

Executed locally on Linux with Node v24.22.3 and npm 11.19.1:

| Check | Result |
| --- | --- |
| `npm run lint` | Passed. |
| `npm test`, FFmpeg available | 28 passed, 0 failed, 0 skipped. |
| `npm test`, FFmpeg unavailable | 26 passed, 0 failed, exactly 2 decoder subtests skipped. |
| Missing FFmpeg with `CUE_REQUIRE_FFMPEG=1` | Failed as required; the acceptance gate cannot silently skip the decoder. |
| Broken FFmpeg executable | Failed as required. |
| `npm run build` and repeated build | Passed; repeat output manifest is deterministic. |
| Built runtime smoke check | CLI help works; server returns app HTML, JavaScript, core module, and demo audio; all 17 output file hashes match unchanged source bytes. |
| Lint negative fixtures | Invalid JS/JSON, missing local import, and unresolved merge marker each fail. |
| Build negative fixtures | Missing required runtime asset fails; modified previous output is preserved and rejected. |
| Source binary comparison | Every supplied WAV/ZIP/media file remains byte-identical. |
| README link comparison | All pre-existing English and Chinese README links/images retained. |

Node 22 and Windows are configured in CI but were not available for local
execution; no remote CI result is claimed. The uploaded source omits five
documentation visuals referenced by release-files.txt: cover.png, fault.png,
restore.png, review.png, and walkthrough.mp4. Full Python release packaging
cannot run from that reduced attachment; its strict checks and media references
are retained. The npm runtime build does not require those documentation
visuals. The unchanged browser acceptance job was not rerun locally.

## Every changed or new file

| Repository-relative path | Change and reason |
| --- | --- |
| `.github/workflows/acceptance.yml` | Add PR and Node 22 Ubuntu/Windows npm checks; explicitly require FFmpeg in the preserved oracle job. |
| `CHANGES.md` | Record scope, reproductions, feature semantics, file inventory, validation, and handoff details. |
| `README.md` | Clarify setup, CLI usage, exit codes, limits, development/build workflow, CI, and add a short Chinese summary while retaining existing media and links. |
| `README.zh-CN.md` | Keep Chinese guidance consistent for the feature, exit codes, checks, build, limits, and release prerequisites. |
| `bin/cue-return.mjs` | Add the optional required-cue eligibility list with validated IDs and exit 3 only after successful report publication. |
| `docs/PROTOCOL.md` | Document the optional CLI check and portable/mandatory decoder verification without changing v1 schemas. |
| `lib/zip.mjs` | Preserve literal BOM filename characters and reject lossy Unicode names before encoding. |
| `package.json` | Add built-in-only lint and build scripts; leave dependencies and package identity unchanged. |
| `packaging.json` | Include tooling scripts and tests in the standalone studio release kit. |
| `release-files.txt` | Add CHANGES, the two tooling scripts, and the new CLI test to the sorted release manifest. |
| `scripts/build.mjs` | Assemble and validate a runnable browser/CLI tree with hashes and protected rebuilds. |
| `scripts/lint.mjs` | Provide real dependency-free source checks on both POSIX and Windows. |
| `test/cli.test.mjs` | Test eligibility outcomes, unchanged reports, apply integration, bad IDs, spaces in paths, and no-clobber publication. |
| `test/oracle.test.mjs` | Preserve always-running PCM/CLI assertions and isolate optional external decoder subtests with a mandatory CI mode. |
| `test/zip.test.mjs` | Add Unicode round-trip/collision regressions and real review rejection of a BOM-prefixed return. |

## Files to delete

None.
