"""Black-box test the shipped standalone kit in a new directory, without a checkout."""
import argparse,hashlib,subprocess,tempfile,zipfile,json,shutil,sys,os
from pathlib import Path,PurePosixPath
def readkit(archive,dest):
    with zipfile.ZipFile(archive) as kit:
        assert kit.testzip() is None
        for n in kit.namelist():
            if PurePosixPath(n).is_absolute() or ".." in PurePosixPath(n).parts or ":" in n or "\\" in n:raise ValueError("Untrusted member")
        kit.extractall(dest)
def demux(exe, path):
    # Decode independently of the application's WAV parser and compare raw stereo
    # frames. The synthetic release fixture is known 16-bit PCM @ 48 kHz.
    return subprocess.check_output([exe,"-v","error","-nostdin","-i",str(path),
                                    "-map","0:a:0","-f","s16le","-acodec","pcm_s16le","pipe:1"])
def ffmpeg():
    exe=os.environ.get("FFMPEG") or shutil.which("ffmpeg")
    if exe:return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        raise SystemExit("Install FFmpeg or set FFMPEG to the executable; it is needed only for this black-box check.")
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--dist",required=True,type=Path);a=p.parse_args()
    dist=a.dist.resolve()
    sums=dict((n,h) for h,n in (l.split() for l in (dist/"SHA256SUMS.txt").read_text().splitlines()))
    for n,h in sums.items():assert hashlib.sha256((dist/n).read_bytes()).hexdigest()==h
    assert len(sums)==3
    decoder=ffmpeg()
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp);tool=root/"tool";job=root/"job";job.mkdir()
        readkit(dist/"cue-return-studio-0.1.0-studio.zip",tool);readkit(dist/"cue-return-studio-0.1.0-session.zip",job)
        cli=tool/"bin/cue-return.mjs";assert cli.is_file() and (tool/"studio/index.html").is_file()
        def call(*args,ok=True):
            a=subprocess.run(["node",str(cli),*map(str,args)],cwd=job,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
            if (a.returncode==0)!=ok:raise RuntimeError(a.stdout.decode("utf8","replace")[-1000:])
        master=job/"examples/session.wav";sh=hashlib.sha256(master.read_bytes()).digest()
        call("send","--master",master,"--labels","examples/regions.txt","--pre-frames","6000","--post-frames","6000","--out","send.zip")
        call("review","--exchange","send.zip","--returns","examples/returns-ready.zip","--out","review.json")
        review=json.loads((job/"review.json").read_text(encoding="utf-8"));assert len(review["rows"])==2 and all(r["eligible"] for r in review["rows"])
        call("apply","--master",master,"--exchange","send.zip","--returns","examples/returns-ready.zip","--review","review.json","--select","C001","--out","version-b")
        result=job/"version-b/repaired.wav";assert result.is_file() and hashlib.sha256(result.read_bytes()).digest()!=sh
        original_pcm=demux(decoder,master)
        return_pcm=demux(decoder,job/"examples/returns/ready/clips/C001.wav")
        assert len(original_pcm)==288000*4 and len(return_pcm)==60000*4
        expected=(original_pcm[:48000*4]+return_pcm[6000*4:54000*4]+original_pcm[96000*4:])
        assert demux(decoder,result)==expected, "FFmpeg: samples outside or inside the approved address differ"
        assert hashlib.sha256(master.read_bytes()).digest()==sh
        rebuilt=root/"regenerated"
        subprocess.run(["node",str(job/"scripts/make-demo.mjs"),"--out",str(rebuilt)],cwd=job,
                       check=True,stdout=subprocess.DEVNULL)
        for f in rebuilt.rglob("*"):
            if f.is_file():assert f.read_bytes()==(job/"examples"/f.relative_to(rebuilt)).read_bytes()
        # Prove undo consumes repaired audio + inverse only: run in an empty
        # isolated folder containing neither a source master nor an exchange.
        isolated=root/"undo-only";isolated.mkdir()
        for name in ("repaired.wav","undo.zip"):shutil.copy2(job/"version-b"/name,isolated/name)
        subprocess.run(["node",str(cli),"undo","--audio","repaired.wav","--patch","undo.zip","--out","restored.wav"],cwd=isolated,check=True)
        assert hashlib.sha256((isolated/"restored.wav").read_bytes()).digest()==sh
        call("apply","--master",master,"--exchange","send.zip","--returns","examples/returns-ready.zip","--review","review.json","--select","C001","--out","version-b",ok=False)
    print("SHIPPED KIT PASS: separate workspace, two eligible returns, partial approval, independent inverse, FFmpeg-verified PCM, regenerated session, no overwrite")
if __name__=="__main__":main()
