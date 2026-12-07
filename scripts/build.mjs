/** Assemble an unchanged, runnable browser/CLI tree using only Node.js. */
import {copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {lintProject} from "./lint.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = path.join(ROOT, "dist"), OUT = path.join(DIST, "studio");
const marker = "build-manifest.json";
const required = [
  "serve.mjs", "LICENSE", "bin/cue-return.mjs", "lib/core.mjs", "lib/zip.mjs",
  "studio/index.html", "studio/studio.js", "studio/studio.css",
  "examples/session.wav", "examples/regions.txt", "examples/returns-ready.zip", "examples/returns-fault.zip",
  "examples/returns/ready/clips/C001.wav", "examples/returns/ready/clips/C002.wav",
];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function collect(directory, prefix = "") {
  const names = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const name = prefix + entry.name;
    if (entry.isSymbolicLink()) throw Error("Linked runtime path refused: " + name);
    if (entry.isDirectory()) names.push(...await collect(path.join(directory, entry.name), name + "/"));
    else if (entry.isFile()) names.push(name);
    else throw Error("Unsupported runtime path: " + name);
  }
  return names.sort();
}

async function build() {
  await lintProject();
  const names = ["LICENSE", "serve.mjs"];
  for (const dir of ["bin", "lib", "studio", "examples"]) {
    const info = await lstat(path.join(ROOT, dir));
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error("Expected runtime directory: " + dir);
    names.push(...await collect(path.join(ROOT, dir), dir + "/"));
  }
  names.sort();
  for (const name of required) if (!names.includes(name)) throw Error("Missing required runtime file: " + name);
  const html = await readFile(path.join(ROOT, "studio/index.html"), "utf8");
  for (const [, reference] of html.matchAll(/(?:src|href)=["'](\.[^"']+)["']/g)) {
    const target = path.posix.normalize(path.posix.join("studio", reference));
    if (!names.includes(target)) throw Error("Missing local page asset: " + reference);
  }

  const distInfo = await lstat(DIST).catch(error => { if (error.code !== "ENOENT") throw error; });
  if (distInfo && (!distInfo.isDirectory() || distInfo.isSymbolicLink())) throw Error("dist must be a regular directory.");
  await mkdir(DIST, {recursive: true});
  const old = await lstat(OUT).catch(error => { if (error.code !== "ENOENT") throw error; });
  if (old) {
    if (!old.isDirectory() || old.isSymbolicLink()) throw Error("Refusing to replace an unmanaged dist/studio path.");
    let previous;
    try { previous = JSON.parse(await readFile(path.join(OUT, marker), "utf8")); } catch { /* The directory is not ours. */ }
    if (previous?.tool !== "cue-return-studio" || previous?.version !== 1 || !previous.files) {
      throw Error("Refusing to replace dist/studio without its build manifest.");
    }
    const existing = (await collect(OUT)).filter(name => name !== marker);
    if (JSON.stringify(existing) !== JSON.stringify(Object.keys(previous.files).sort())) throw Error("dist/studio contains untracked files; move it before rebuilding.");
    for (const name of existing) {
      if (digest(await readFile(path.join(OUT, name))) !== previous.files[name]) throw Error("dist/studio was modified: " + name + "; move it before rebuilding.");
    }
  }

  const stage = await mkdtemp(path.join(DIST, ".studio-build-"));
  try {
    const files = {};
    for (const name of names) {
      const source = path.join(ROOT, name), destination = path.join(stage, name);
      await mkdir(path.dirname(destination), {recursive: true});
      await copyFile(source, destination);
      files[name] = digest(await readFile(destination));
    }
    // Check the assembled tree as well, so a source-only import cannot ship.
    await lintProject(stage);
    await writeFile(path.join(stage, marker), JSON.stringify({tool: "cue-return-studio", version: 1, files}, null, 2) + "\n");
    if (old) await rm(OUT, {recursive: true});
    await rename(stage, OUT);
    console.log(`Built ${names.length} unchanged runtime files in dist/studio. Run: node dist/studio/serve.mjs`);
  } finally {
    await rm(stage, {recursive: true, force: true});
  }
}

build().catch(error => { console.error("Build failed: " + error.message); process.exitCode = 1; });
