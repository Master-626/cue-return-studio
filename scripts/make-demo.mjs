// Midnight Relay: an original musical test signal, synthesized offline.
// No loops, samples, codecs, microphones, network calls or external libraries.
// node scripts/make-demo.mjs --out NEW_DIRECTORY
import { mkdir, writeFile, readdir, access } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const SR = 48000, FRAMES = SR * 6, HANDLE = 6000;
const tr = Math.trunc, lim = n => Math.min(32767, Math.max(-32768, tr(n)));
const SHA = b => createHash("sha256").update(b).digest("hex");

function text(t) { return Buffer.from(t, "ascii"); }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function block(id, data) {
  return Buffer.concat([text(id), u32(data.byteLength), data, Buffer.alloc(data.byteLength & 1)]);
}
function wave(pcm, master = false) {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(2, 2); fmt.writeUInt32LE(SR, 4);
  fmt.writeUInt32LE(SR * 4, 8); fmt.writeUInt16LE(4, 12); fmt.writeUInt16LE(16, 14);
  const info = Buffer.concat([text("INFO"), block("INAM", text("Midnight Relay\0")),
    block("IART", text("Cue Return Studio\0")), block("ICMT", text("Original procedural stereo percussion.\0"))]);
  const chunks = [text("WAVE"), block("fmt ", fmt)];
  if (master) chunks.push(block("JUNK", text("clock"))); // intentionally odd size + padding
  chunks.push(block("data", pcm));
  if (master) chunks.push(block("LIST", info)); // metadata after the PCM, not part of the final cue
  const body = Buffer.concat(chunks);
  return Buffer.concat([text("RIFF"), u32(body.length), body]);
}

// Smooth parabolic oscillator. Integer phases, seeded noise, finite note
// envelopes and explicit rounding make the source reproducible across hosts.
function osc(phase) {
  const p = phase % SR, half = SR / 2, x = p % half;
  return (p >= half ? -1 : 1) * tr(4 * x * (half - x) * 32767 / (half * half));
}
function env(age, length, strength) {
  if (age < 0 || age >= length) return 0;
  return tr(strength * (length - age) * (length - age) / (length * length));
}
function synth() {
  const pcm = Buffer.alloc(FRAMES * 4);
  let state = 0x43f0e92d, lastNoise = 0;
  const beat = 18000, step = 4500;
  const kickSteps = new Set([0, 3, 8, 10]);
  const bellSteps = new Map([[2,294], [6,440], [9,349], [12,523], [14,392]]);
  const hats = [3200,1300,2100,1550,2600,1450,1800,1100];
  let lastKick=-99999, lastSnare=-99999, lastBell=-99999, pitch=294, bellRight=false;
  for(let i=0;i<FRAMES;i++) {
    const sub = tr(i / step), pos = sub % 16, t = i % step;
    if (!t) {
      if(kickSteps.has(pos)) lastKick=i;
      if(pos===4||pos===12) lastSnare=i;
      if(bellSteps.has(pos)) {lastBell=i; pitch=bellSteps.get(pos); bellRight=(sub%3===0);}
    }
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    const noise=(state>>>16)-32768, high=tr((noise-lastNoise)/2);lastNoise=noise;
    const k=i-lastKick, n=i-lastSnare, b=i-lastBell;
    const kickPhase=k*51+tr(122*k*1200/(k+1200));
    const kick=tr(osc(kickPhase)*env(k,11500,11300)/32768);
    const snap=tr(noise*env(n,7800,5400)/32768)+tr(osc(n*177)*env(n,5400,2600)/32768);
    const hat=tr(high*env(t,pos%8===6?5400:2350,hats[sub%8])/32768);
    const bell=tr(osc(b*pitch)*env(b,9600,3400)/32768)+tr(osc(b*(pitch*2+2))*env(b,4400,860)/32768);
    const aL=tr(bell*(bellRight?42:95)/100), aR=tr(bell*(bellRight?95:42)/100);
    const fade=Math.min(960, i+1, FRAMES-i);
    const left=lim((kick+snap+hat+aL)*fade/960),right=lim((kick+tr(snap*91/100)-tr(hat*45/100)+aR)*fade/960);
    pcm.writeInt16LE(left,i*4);pcm.writeInt16LE(right,i*4+2);
  }
  return pcm;
}

function makeReturn(master, start, end, index) {
  const src=master.subarray((start-HANDLE)*4,(end+HANDLE)*4);
  const out=Buffer.alloc(src.length);
  let changedCore=0, changedHandles=0;
  for(let i=0;i<src.length/4;i++) {
    const l=src.readInt16LE(i*4),r=src.readInt16LE(i*4+2);
    const handle=(i<HANDLE||i>=HANDLE+end-start);
    let a,c;
    if(handle) {
      // Audible monitor cue confined to the disposable handles.
      const chirp=tr(osc(i*(index===1?901:724))*2100/32768);
      a=lim(l+chirp); c=lim(r-chirp);
    } else if(index===1) { a=tr(l*45/100);c=tr(r*65/100); }
    else { a=r;c=-l; }
    out.writeInt16LE(a,i*4);out.writeInt16LE(c,i*4+2);
    if(a!==l||c!==r) { if(handle) changedHandles++; else changedCore++; }
  }
  return {out,changedCore,changedHandles};
}

export async function generate(out, withZip=true) {
  try { if((await readdir(out)).length) throw Error("Choose a new or empty demo directory."); }
  catch(err){if(err.code!=="ENOENT")throw err;}
  const put=async (name,bytes)=>{const p=join(out,name);await mkdir(dirname(p),{recursive:true});await writeFile(p,bytes,{flag:"wx"});};
  const master=synth(), wav=wave(master,true);
  const ready={},fault={},report={title:"Midnight Relay",source:"Original algorithmic percussion; no external samples.",
    sampleRate:SR,channels:2,bits:16,frames:FRAMES,masterSha256:SHA(wav),preFrames:HANDLE,postFrames:HANDLE,regions:[]};
  for(const [id,s,e,idx] of [["C001",48000,96000,1],["C002",144000,192000,2]]) {
    const {out:data,changedCore,changedHandles}=makeReturn(master,s,e,idx);
    const key="clips/"+id+".wav";ready[key]=wave(data);
    fault[key]=idx===2?wave(data.subarray(0,-4)):ready[key];
    await put("returns/ready/"+key,ready[key]);
    // The bad packet contains good C001 + short C002. Keep just the distinct
    // incorrect file in the unpacked fault folder to avoid confusing duplicates.
    if(idx===2)await put("returns/fault/"+key,fault[key]);
    report.regions.push({id,label:"Backbeat",start:s,end:e,changedCoreFrames:changedCore,
      changedHandleFrames:changedHandles,expectedReturnFrames:data.length/4,readySha256:SHA(ready[key])});
  }
  await put("session.wav",wav);
  await put("regions.txt","1.000000\t2.000000\tBackbeat\n3.000000\t4.000000\tBackbeat\n");
  await put("oracle.json",JSON.stringify(report,null,2)+"\n");
  if(withZip) {
    const {encodeZip}=await import("../lib/zip.mjs");
    await put("returns-ready.zip",await encodeZip(ready));
    await put("returns-fault.zip",await encodeZip(fault));
  }
  return report;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const argv=process.argv.slice(2);if(argv[0]!=="--out"||!argv[1]||argv.length>3)throw Error("Use --out NEW_DIRECTORY");
  if(argv[2]!==undefined&&argv[2]!=="--without-zip")throw Error("Unknown option");
  console.log(JSON.stringify(await generate(resolve(argv[1]),argv[2]!=="--without-zip"),null,2));
}
