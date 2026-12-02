"""Verify the project guide and playable application captures. Read-only on public URL."""
import argparse, hashlib, json, os, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urljoin
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_):pass
def verify(base,shot=None):
    media=ROOT/"docs/media"
    with sync_playwright() as pw:
        opts={}
        executable=os.environ.get("CUE_BROWSER_EXECUTABLE")
        if not executable and os.name=="nt":
            executable=next((str(p) for p in (Path("C:/Program Files/Google/Chrome/Application/chrome.exe"),Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")) if p.is_file()),None)
        if executable:opts["executable_path"]=executable
        if os.environ.get("CUE_BROWSER_PROXY"):opts["proxy"]={"server":os.environ["CUE_BROWSER_PROXY"]}
        b=pw.chromium.launch(**opts);page=b.new_page(viewport={"width":1440,"height":960});errs=[]
        page.on("pageerror",lambda e:errs.append(str(e)));page.on("response",lambda r:errs.append([r.status,r.url.split("?")[0]]) if r.status>=400 else None)
        r=page.goto(base);assert r.status==200;assert "Two Backbeats." in page.locator("h1").inner_text()
        assert page.locator(".hero").evaluate("i=>i.decode().then(()=>i.naturalWidth)") ==1280
        assert page.locator("a.btn").first.get_attribute("href")=="https://github.com/Master-626/cue-return-studio/releases/latest"
        states=[]
        for item in [*page.locator("audio").all(),page.locator("video")]:
            item.scroll_into_view_if_needed()
            states.append(item.evaluate("""v=>new Promise((ok,no)=>{v.muted=true;const stop=setTimeout(()=>no(Error('no playback')),8000);const f=()=>{if(v.currentTime>.34){clearTimeout(stop);v.pause();v.removeEventListener('timeupdate',f);ok({duration:v.duration,elapsed:v.currentTime,width:v.videoWidth||0,height:v.videoHeight||0,frames:v.getVideoPlaybackQuality?.().totalVideoFrames||0});}};v.addEventListener('timeupdate',f);v.play().catch(no)})"""))
        assert states[0]["duration"]==states[1]["duration"]==1 and states[-1]["frames"]>0 and states[-1]["width"]==1440
        hashes={}
        for f in sorted(media.iterdir()):
            resp=page.request.get(urljoin(base,"media/"+f.name));assert resp.ok
            assert resp.body()==f.read_bytes(),f.name
            hashes[f.name]=hashlib.sha256(f.read_bytes()).hexdigest()
        page.set_viewport_size({"width":375,"height":800});assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        page.set_viewport_size({"width":1440,"height":960});page.evaluate("scrollTo(0,0)")
        if shot:page.screenshot(path=str(shot),animations="disabled")
        assert not errs,errs
        print(json.dumps({"ok":True,"url":base,"media":hashes,"players":states,"mobileFit":True,"pageErrors":errs},indent=2));b.close()
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--url");p.add_argument("--screenshot",type=Path);a=p.parse_args()
    if a.url:
        expected="https://master-626.github.io/cue-return-studio/"
        if a.url != expected:raise SystemExit("Use this project's deployed Pages URL or omit for loopback.")
        verify(a.url,a.screenshot)
    else:
        with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=ROOT/"docs")) as s:
            t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
            try:verify("http://127.0.0.1:%d/"%s.server_port,a.screenshot)
            finally:s.shutdown();t.join()
