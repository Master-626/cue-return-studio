"""Extract the two literal first-cue PCM cores for the static site's A/B player."""
from pathlib import Path
import wave
from io import BytesIO
ROOT=Path(__file__).resolve().parents[1]
def cut(name,start,out):
    with wave.open(str(ROOT/name),"rb") as w:
        assert (w.getnchannels(),w.getsampwidth(),w.getframerate())==(2,2,48000)
        w.setpos(start);b=w.readframes(48000);assert len(b)==192000
    fp=BytesIO()
    with wave.open(fp,"wb") as w:w.setparams((2,2,48000,48000,'NONE','not compressed'));w.writeframes(b)
    dest=ROOT/"docs/media"/out;dest.write_bytes(fp.getvalue())
if __name__=="__main__":
    cut("examples/session.wav",48000,"original-cue.wav")
    cut("examples/returns/ready/clips/C001.wav",6000,"returned-cue.wav")
