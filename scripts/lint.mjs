/** Dependency-free syntax, JSON, local-import and conflict-marker checks. */
import {readdir, readFile, lstat} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ignored = new Set([".git", "node_modules", "dist", "runs", "__pycache__", ".pytest_cache"]);
const textExtensions = new Set([".mjs", ".js", ".cjs", ".json", ".md", ".txt", ".yml", ".yaml", ".html", ".css", ".py"]);
const scriptExtensions = new Set([".mjs", ".js", ".cjs"]);
const decoder = new TextDecoder("utf-8", {fatal: true});
const portable = name => name.split(path.sep).join("/");

async function filesIn(root, directory = root) {
  const files = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    if (ignored.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw Error("Linked project path refused: " + portable(path.relative(root, file)));
    if (entry.isDirectory()) files.push(...await filesIn(root, file));
    else if (entry.isFile()) files.push(file);
  }
  return files.sort();
}

export async function lintProject(root = ROOT) {
  const errors = [];
  let scripts = 0, json = 0, texts = 0;
  for (const file of await filesIn(root)) {
    const ext = path.extname(file), name = portable(path.relative(root, file));
    if (!textExtensions.has(ext) && ![".gitignore", ".gitattributes", "LICENSE"].includes(path.basename(file))) continue;
    let source;
    try { source = decoder.decode(await readFile(file)); }
    catch (error) { errors.push(name + ": " + error.message); continue; }
    texts++;
    if (/^(?:<{7}|>{7}|\|{7})(?: .*)?$/m.test(source)) errors.push(name + ": unresolved merge-conflict marker");
    if (ext === ".json") {
      json++;
      try { JSON.parse(source); } catch (error) { errors.push(name + ": " + error.message); }
    }
    if (!scriptExtensions.has(ext)) continue;
    scripts++;
    const checked = spawnSync(process.execPath, ["--check", file], {encoding: "utf8"});
    if (checked.error || checked.status !== 0) errors.push(name + ": " + (checked.error?.message || checked.stderr.trim()));
    // Resolve literal static imports/re-exports; Node itself checks their syntax.
    const imports = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^;"'\n]*?\s+from\s*)?["']([^"']+)["']/g;
    for (const match of source.matchAll(imports)) {
      const specifier = match[1];
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) continue;
      const target = fileURLToPath(new URL(specifier, pathToFileURL(file)));
      const relative = path.relative(root, target);
      const info = await lstat(target).catch(() => null);
      if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) || !info?.isFile() || info.isSymbolicLink()) {
        errors.push(name + ": missing or unsupported local import " + specifier);
      }
    }
  }
  if (errors.length) throw Error(errors.join("\n"));
  return {scripts, json, texts};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  lintProject().then(({scripts, json, texts}) => {
    console.log(`Lint passed: ${scripts} JavaScript files, ${json} JSON files, ${texts} text files.`);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
