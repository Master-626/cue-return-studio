"""Repackage tagged reviewed bytes using only Python 3.11+; no Git or network needed."""
import argparse,hashlib,json,tempfile,zipfile
from pathlib import Path,PurePosixPath
ROOT=Path(__file__).resolve().parents[1]
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("--out",required=True,type=Path);dest=ap.parse_args().out.absolute()
    if dest.exists() or dest.is_symlink():raise SystemExit("Release directory exists: choose a new one")
    recipe=json.loads((ROOT/"packaging.json").read_text(encoding="utf8"));names=(ROOT/"release-files.txt").read_text(encoding="utf8").splitlines()
    if names!=sorted(set(names)) or "release-files.txt" not in names:raise ValueError("Invalid member list")
    for n in names:
        s=PurePosixPath(n);p=ROOT/n
        if s.is_absolute() or s.as_posix()!=n or ".." in s.parts or "\\" in n or ":" in n or not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(ROOT):raise ValueError(n)
    def data(n):
        b=(ROOT/n).read_bytes()
        return b if Path(n).suffix.lower() in recipe["binary"] else b.replace(b"\r\n",b"\n")
    dest.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as t:
        stage=Path(t)/"ready";stage.mkdir()
        for kit in recipe["kits"]:
            name=kit["file"]
            if Path(name).name!=name or not name.endswith(".zip"):raise ValueError(name)
            chosen=[n for n in names if n in kit.get("also",[]) or any(n.startswith(v) for v in kit["prefixes"])]
            if not chosen or not set(kit.get("also",[]))<=set(chosen):raise ValueError("No kit member")
            with zipfile.ZipFile(stage/name,"x") as z:
                for n in chosen:
                    key=zipfile.ZipInfo(kit.get("root","")+n,(2020,1,1,0,0,0));key.create_system=3;key.external_attr=(0o100755 if n in kit.get("executable",[]) else 0o100644)<<16;z.writestr(key,data(n))
            with zipfile.ZipFile(stage/name) as z: assert z.testzip() is None and len(z.namelist())==len(chosen)
        lines="".join(hashlib.sha256(p.read_bytes()).hexdigest()+"  "+p.name+"\n" for p in sorted(stage.iterdir()))
        (stage/"SHA256SUMS.txt").write_text(lines,encoding="ascii",newline="\n");stage.rename(dest);print(lines,end="")
if __name__=="__main__": main()
