"""Create the 1280x640 cover from the real, already captured desk. No mock data."""
import argparse,base64,os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument("--out",type=Path,required=True);a=p.parse_args()
html=(ROOT/"docs/cover-template.html").read_text(encoding="utf8")
html=html.replace("media/review.png","data:image/png;base64,"+base64.b64encode((ROOT/"docs/media/review.png").read_bytes()).decode())
with sync_playwright() as pw:
    executable=os.environ.get("CUE_BROWSER_EXECUTABLE")
    if not executable and os.name=="nt":
        executable=next((str(e) for e in (Path("C:/Program Files/Google/Chrome/Application/chrome.exe"),Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")) if e.is_file()),None)
    b=pw.chromium.launch(**({"executable_path":executable} if executable else {}));page=b.new_page(viewport={"width":1280,"height":640},device_scale_factor=1);page.set_content(html)
    page.locator("img").evaluate("i=>i.decode()");a.out.parent.mkdir(parents=True,exist_ok=True)
    page.screenshot(path=str(a.out),animations="disabled");b.close()
