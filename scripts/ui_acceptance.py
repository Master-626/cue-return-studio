"""Offline browser integration test; --media creates real browser captures (recording is silent).
Run from the source kit. Requires Playwright/Chromium and Node 22+. Media mode
also needs the Playwright FFmpeg browser payload and ffmpeg or imageio-ffmpeg.
"""
import argparse, hashlib, json, os, shutil, struct, subprocess, tempfile, zipfile
from contextlib import contextmanager
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
EX=ROOT/"examples"

def sha(b):
    return hashlib.sha256(b).hexdigest()

def pcm(b):
    assert b[:4]==b"RIFF" and b[8:12]==b"WAVE"
    pos=12
    while pos<len(b):
        size=struct.unpack_from("<I",b,pos+4)[0]
        if b[pos:pos+4]==b"data":return pos+8,size
        pos+=8+size+(size&1)
    raise AssertionError("missing PCM")

@contextmanager
def server():
    proc=subprocess.Popen(["node",str(ROOT/"serve.mjs"),"--port","0"],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,cwd=ROOT)
    try:
        line=proc.stdout.readline().strip()
        assert line.startswith("Cue Return Studio: http://127.0.0.1:") and line.endswith("/studio/"),line
        yield line.split(" ",3)[-1]
    finally:
        proc.terminate()
        try: proc.wait(timeout=8)
        except subprocess.TimeoutExpired: proc.kill(); proc.wait()

def check(media=None):
    oracle=json.loads((EX/"oracle.json").read_text())
    source=(EX/"session.wav").read_bytes()
    assert oracle["masterSha256"]==sha(source)
    with tempfile.TemporaryDirectory() as temp, server() as base, sync_playwright() as pw:
        tmp=Path(temp)
        executable=os.environ.get("CUE_BROWSER_EXECUTABLE") or os.environ.get("CALBENCH_BROWSER_EXECUTABLE")
        if not executable and os.name=="nt":
            for p in [Path("C:/Program Files/Google/Chrome/Application/chrome.exe"),Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")]:
                if p.is_file():executable=str(p);break
        browser=pw.chromium.launch(headless=True,**({"executable_path":executable} if executable else {}))
        config=dict(viewport={"width":1440,"height":990},device_scale_factor=1,accept_downloads=True)
        if media:
            media.mkdir(parents=True,exist_ok=True)
            config.update(record_video_dir=str(tmp/"capture"),record_video_size=config["viewport"])
        ctx=browser.new_context(**config);page=ctx.new_page();page.set_default_timeout(14000)
        errors=[];page.on("pageerror",lambda x:errors.append(str(x)))
        def hold(ms):
            if media:page.wait_for_timeout(ms)
        def click(selector):
            page.locator(selector).click()
        def download(selector,dest):
            with page.expect_download() as task:click(selector)
            task.value.save_as(dest)
            assert dest.is_file() and dest.stat().st_size>0
        def play(which,mode,sec):
            click("#listen"+which);page.select_option("#listenMode",mode)
            expect(page.locator("#player")).to_have_js_property("duration",sec)
            page.locator("#player").evaluate("a=>a.play()")
            page.locator("#player").evaluate("a=>new Promise((resolve,reject)=>{if(a.currentTime>.28)return resolve();const t=setTimeout(()=>reject(Error('audio did not advance')),4000);const f=()=>{if(a.currentTime>.28){clearTimeout(t);a.removeEventListener('timeupdate',f);resolve();}};a.addEventListener('timeupdate',f)})")
            page.locator("#player").evaluate("a=>a.pause()")
        page.goto(base,wait_until="load")
        expect(page.locator("#cueLabel")).to_have_text("Backbeat")
        expect(page.locator("#cueList button")).to_have_count(2)
        expect(page.locator("#changed")).to_have_text("47,926")
        expect(page.locator("#ignored")).to_have_text("11,997")
        expect(page.locator("#apply")).to_be_disabled()
        assert page.locator("#wa polygon").count()==2 and page.locator("#wb polygon").count()==2
        if media:page.screenshot(path=str(media/"review.png"),animations="disabled")
        hold(1350)
        play("A","core",1.0);hold(800)
        play("B","full",1.25);hold(1000)
        click('[data-id="C002"]');expect(page.locator("#changed")).to_have_text("46,535");hold(750)
        click('[data-id="C001"]');page.locator("#approval").check();hold(850)
        click("#apply");expect(page.locator("#outputs")).to_be_visible();hold(1200)
        repaired,patch,receipt=tmp/"repaired.wav",tmp/"undo.zip",tmp/"receipt.json"
        download("#dlAudio",repaired);download("#dlUndo",patch);download("#dlReceipt",receipt)
        dx,_=pcm(source);returned=(EX/"returns/ready/clips/C001.wav").read_bytes();rx,_=pcm(returned)
        rebuilt=bytearray(source);rebuilt[dx+4*48000:dx+4*96000]=returned[rx+4*6000:rx+4*54000]
        assert repaired.read_bytes()==bytes(rebuilt) and sha(rebuilt)!=sha(source)
        rr=json.loads(receipt.read_text()); assert rr["masterSha256"]==sha(source)
        click('[data-tab="restore"]');page.set_input_files("#rendered",str(repaired));page.set_input_files("#inverse",str(patch));click("#doUndo")
        expect(page.locator("#restoredInfo")).to_contain_text(sha(source))
        recovered=tmp/"restored.wav";download("#dlRestored",recovered);assert recovered.read_bytes()==source
        if media:page.screenshot(path=str(media/"restore.png"),animations="disabled")
        hold(1500)
        movie=page.video
        assert not errors,errors
        ctx.close()
        if media:
            ff=shutil.which("ffmpeg")
            if not ff:
                import imageio_ffmpeg;ff=imageio_ffmpeg.get_ffmpeg_exe()
            subprocess.run([ff,"-v","error","-y","-i",str(movie.path()),"-an","-c:v","libx264","-pix_fmt","yuv420p","-crf","19","-threads","3","-movflags","+faststart",str(media/"walkthrough.mp4")],check=True)
            subprocess.run([ff,"-v","error","-i",str(media/"walkthrough.mp4"),"-f","null","-"],check=True)
        # A fresh tab, separate state: exercise a real, failing customer upload,
        # corrected return, exported exchange reconstruction, and standalone undo.
        ctx=browser.new_context(viewport=config["viewport"],accept_downloads=True);page=ctx.new_page()
        page.on("pageerror",lambda x:errors.append(str(x)))
        page.goto(base);expect(page.locator("#cueList button")).to_have_count(2)
        click('[data-tab="handoff"]');page.set_input_files("#master",str(EX/"session.wav"));page.set_input_files("#labels",str(EX/"regions.txt"))
        page.fill("#pre","6000");page.fill("#post","6000");click("#build")
        expect(page.locator("#rowStatus")).to_have_text("Missing return")
        exchange=tmp/"exchange.zip";download("#exchangeDownload",exchange)
        with zipfile.ZipFile(exchange) as z:assert {"exchange.json","clips/C001.wav","clips/C002.wav"}==set(z.namelist()) and z.testzip() is None
        click('[data-tab="handoff"]');page.set_input_files("#resumeMaster",str(EX/"session.wav"));page.set_input_files("#resumeZip",str(exchange));click("#resume")
        expect(page.locator("#origin")).to_have_text("Resumed handoff")
        click("#newReturns");page.set_input_files("#returnInput",str(EX/"returns-fault.zip"));click("#loadReturns");click('[data-id="C002"]')
        expect(page.locator("#rowStatus")).to_have_text("Invalid return")
        expect(page.locator("#length")).to_have_text("59,999 / 60,000");expect(page.locator("#approval")).to_be_disabled()
        if media:
            page.evaluate("scrollTo(0,0)");page.screenshot(path=str(media/"fault.png"),animations="disabled")
        click("#newReturns");page.set_input_files("#singleInput",str(EX/"returns/ready/clips/C002.wav"));click("#assign")
        expect(page.locator("#approval")).to_be_enabled();expect(page.locator("#changed")).to_have_text("46,535")
        page.set_viewport_size({"width":375,"height":800});assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),"mobile overflow"
        click('[data-tab="restore"]');page.set_input_files("#inverse",str(patch));page.set_input_files("#rendered",str(EX/"session.wav"));click("#doUndo")
        expect(page.locator("#message")).to_have_class("error");expect(page.locator("#dlRestored")).to_be_disabled()
        page.set_input_files("#rendered",str(repaired));click("#doUndo");expect(page.locator("#restoredInfo")).to_contain_text(sha(source))
        assert not errors,errors;ctx.close();browser.close()
        print("BROWSER PASS: A/B decoded and played; exact core/handle counts; partial apply preserved non-data bytes; three downloads; recovered SHA "+sha(source)+"; uploaded/resumed exchange; wrong length blocked; corrected return and clean rollback; mobile fit.")

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--media",type=Path);check(parser.parse_args().media)
