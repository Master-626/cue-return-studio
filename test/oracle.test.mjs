// Independent oracle. Does not call product WAV parsing, segmentation or synthesis
// to build expectations. A raw PCM decoder from FFmpeg also checks the CLI path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm, mkdir, rename, readdir, unlink, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { send, review, apply, undo } from "../lib/core.mjs";
import { decodeZip } from "../lib/zip.mjs";

const REPO=dirname(dirname(fileURLToPath(import.meta.url))), EX=join(REPO,"examples");
const FFMPEG=process.env.FFMPEG||"ffmpeg", cliFile=join(REPO,"bin","cue-return.mjs");
const ffmpegProbe=spawnSync(FFMPEG,["-version"],{encoding:"utf8",timeout:10000});
// An absent optional decoder must not skip the product or CLI assertions. A
// broken installed decoder, or a mandatory CI oracle, must still fail.
const ffmpegSkip=ffmpegProbe.error?.code==="ENOENT"&&process.env.CUE_REQUIRE_FFMPEG!=="1"
  ? "FFmpeg is not installed; independent Node PCM/CLI checks still run. Set CUE_REQUIRE_FFMPEG=1 to require this oracle."
  : false;
async function externalOracle(t,name,check) {
  await t.test(name,{skip:ffmpegSkip},()=>{
    assert.equal(ffmpegProbe.status,0,"FFmpeg oracle is required but unavailable: "+
      (ffmpegProbe.error?.message||ffmpegProbe.stderr||"ffmpeg -version failed"));
    check();
  });
}
const master=await readFile(join(EX,"session.wav"));
const labels=await readFile(join(EX,"regions.txt"),"utf8");
const opts={preFrames:6000,postFrames:6000};
const ready=Object.fromEntries(await Promise.all(["C001","C002"].map(async id=>["clips/"+id+".wav",await readFile(join(EX,"returns","ready","clips",id+".wav"))])));
const fault={...ready,"clips/C002.wav":await readFile(join(EX,"returns","fault","clips","C002.wav"))};
const sha=b=>createHash("sha256").update(b).digest("hex");
const equal=(b,c,what)=>assert.ok(Buffer.from(b).equals(Buffer.from(c)),what);

// Standard RIFF walk solely for the independent assertions; each file is a
// pristine generated fixture. Test fixtures need not begin PCM at byte 44.
function chunks(wave) {
  const b=Buffer.from(wave), cs=[];
  assert.equal(b.toString("ascii",0,4),"RIFF");
  assert.equal(b.toString("ascii",8,12),"WAVE");
  assert.equal(b.readUInt32LE(4)+8,b.length);
  for(let p=12;p<b.length;) {
    const n=b.readUInt32LE(p+4),begin=p+8,end=begin+n;
    assert.ok(end<=b.length);
    cs.push({id:b.toString("ascii",p,p+4),start:begin,end,bytes:b.subarray(begin,end)});
    p=end+(n%2);
  }
  return cs;
}
const pcm=wav=>chunks(wav).find(c=>c.id==="data").bytes;
function ff(wav) {
  const r=spawnSync(FFMPEG,["-hide_banner","-nostats","-loglevel","error","-f","wav","-i","pipe:0",
    "-map","0:a:0","-c:a","pcm_s16le","-f","s16le","pipe:1"],{input:Buffer.from(wav),maxBuffer:8*1024*1024,timeout:15000});
  assert.equal(r.status,0,"Required external FFmpeg decoder failed: "+(r.error?.message||r.stderr?.toString()));
  return r.stdout;
}
function expectedPCM(b,ids) {
  const expected=Buffer.from(b);
  for(const id of ids) {
    const low=id==="C001"?48000:144000,high=low+48000;
    for(let i=low;i<high;i++) {
      const l=b.readInt16LE(i*4),r=b.readInt16LE(i*4+2);
      expected.writeInt16LE(id==="C001"?Math.trunc(45*l/100):r,i*4);
      expected.writeInt16LE(id==="C001"?Math.trunc(65*r/100):-l,i*4+2);
    }
  }
  return expected;
}
function whole(wav, expected) {
  const d=chunks(wav).find(c=>c.id==="data"), result=Buffer.from(wav);
  assert.equal(expected.length,d.end-d.start);
  expected.copy(result,d.start);return result;
}
function tinyWav(bits=16, count=16, rate=8000, channels=1) {
  const align=channels*bits/8, n=count*align;
  const b=Buffer.alloc(44+n+(n%2));
  b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(channels,22);
  b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*align,28);
  b.writeUInt16LE(align,32);b.writeUInt16LE(bits,34);b.write("data",36);b.writeUInt32LE(n,40);
  for(let i=0;i<n;i++)b[44+i]=(17+i*39)%256;
  return b;
}

test("fixture: duplicates keep separate frame ranges, handles and independently counted return edits",async()=>{
  const expectedMaster="dd35c81b83cbc4fa42ba95d1ab784904c7f577fe9040ae4727fa844a9b46dc8c";
  assert.equal(sha(master),expectedMaster);
  assert.deepEqual(chunks(master).map(c=>c.id),["fmt ","JUNK","data","LIST"]);
  assert.equal(chunks(master)[1].bytes.length,5);
  const wire=await send(master,labels,opts),report=await review(wire,ready);
  assert.deepEqual(Object.keys(wire).sort(),["clips/C001.wav","clips/C002.wav","exchange.json"]);
  const original=pcm(master);
  for(const [i,id] of ["C001","C002"].entries()) {
    const r=report.rows.find(x=>x.id===id),begin=i===0?48000:144000;
    assert.equal(r.label,"Backbeat");assert.ok(r.eligible);
    assert.deepEqual([r.start,r.end,r.pre,r.post],[begin,begin+48000,6000,6000]);
    equal(pcm(wire["clips/"+id+".wav"]),original.subarray((begin-6000)*4,(begin+54000)*4),"source clip boundaries");
    const live=pcm(ready["clips/"+id+".wav"]),ref=original.subarray((begin-6000)*4,(begin+54000)*4);
    let core=0,handle=0;
    for(let n=0;n<60000;n++) if(live.readUInt32LE(4*n)!==ref.readUInt32LE(4*n)) {
      if(n<6000||n>=54000)handle++;else core++;
    }
    assert.deepEqual([core,handle],i===0?[47926,11997]:[46535,11998]);
    assert.deepEqual([r.changedCoreFrames,r.changedHandleFrames],[core,handle]);
  }
  const chosen=["C001","C002"],result=await apply(master,wire,ready,report,chosen);
  equal(result.audio,whole(master,expectedPCM(original,chosen)),"all RIFF headers, pads, metadata, unselected samples and returned cores");
  equal(await undo(result.audio,result.undoEntries),master,"inverse restores exact master");
  assert.equal(sha(master),expectedMaster);
});

test("only the valid selected row is committed; fault is exactly one stereo frame short",async()=>{
  const wire=await send(master,labels,opts),r=await review(wire,fault);
  assert.equal(pcm(fault["clips/C002.wav"]).length/4,59999);
  assert.ok(r.rows.find(x=>x.id==="C001").eligible);
  const bad=r.rows.find(x=>x.id==="C002");assert.equal(bad.eligible,false);assert.ok(bad.reasons.length);
  await assert.rejects(()=>apply(master,wire,fault,r,["C002"]));
  const fixed=await apply(master,wire,fault,r,["C001"]);
  equal(fixed.audio,whole(master,expectedPCM(pcm(master),["C001"])),"invalid return never spilled into output");
  assert.ok(Object.values(fixed.undoEntries).reduce((s,b)=>s+b.byteLength,0)<master.length/2,"undo is a bounded segment patch, not whole original");
});

test("time conversion checks a half-frame tie, clipped handles, adjacent half-open ranges",async()=>{
  const wav=tinyWav(), wire=await send(wav,"0.0000625\t0.0001875\tA\n0.0001875\t0.002\tB\n",{preFrames:9,postFrames:5});
  const returning=Object.fromEntries(Object.entries(wire).filter(([k])=>k.endsWith(".wav")));
  const r=await review(wire,returning);
  assert.deepEqual(r.rows.map(x=>[x.start,x.end,x.pre,x.post]),[[1,2,1,5],[2,16,2,0]]);
  assert.ok(r.rows.every(x=>x.changedCoreFrames===0&&x.changedHandleFrames===0));
  equal(pcm(returning["clips/C001.wav"]),pcm(wav).subarray(0,14),"first clip covers 7 mono 16-bit frames");
  for(const bad of ["0\t0\tPoint", "0.001\t0.0005\tReversed","0\t0.004\tOutside",
    "0.000\t0.001\tLeft\n0.0005\t0.002\tRight","-0.001\t0.001\tNegative"]) {
    await assert.rejects(()=>send(wav,bad,{preFrames:0,postFrames:0}),bad);
  }
});

test("unsupported or inconsistent RIFF is not reinterpreted as standard PCM",async()=>{
  const ok=tinyWav(), lab="0\t0.001\tT";
  for(const [name,mutate] of [
    ["float tag",b=>b.writeUInt16LE(3,20)],
    ["wrong block align",b=>b.writeUInt16LE(4,32)],
    ["wrong bytes per second",b=>b.writeUInt32LE(1337,28)],
    ["truncated RIFF declaration",b=>b.writeUInt32LE(b.length-9,4)],
    ["chunk overruns file",b=>b.writeUInt32LE(1024,40)],
  ]) {
    const changed=Buffer.from(ok);mutate(changed);await assert.rejects(()=>send(changed,lab,{}),name);
  }
  const wire=await send(master,labels,opts);
  for(const wrong of [tinyWav(16,60000,24000,2),tinyWav(16,60000,48000,1)]) {
    const returns={...ready,"clips/C001.wav":wrong}, r=await review(wire,returns);
    const row=r.rows.find(x=>x.id==="C001");
    assert.equal(row.eligible,false);assert.ok(row.reasons.length);
    await assert.rejects(()=>apply(master,wire,returns,r,["C001"]));
  }
});

test("approval is bound to source/exchange/returned bytes, and undo to the exact rendered file",async()=>{
  const wire=await send(master,labels,opts),r=await review(wire,ready);
  const metadataOnly=Buffer.from(master);metadataOnly[chunks(master).find(x=>x.id==="JUNK").start]^=7;
  await assert.rejects(()=>apply(metadataOnly,wire,ready,r,["C001"]));
  const other={...ready,"clips/C001.wav":Buffer.from(ready["clips/C001.wav"])};
  other["clips/C001.wav"][44+24000]^=1;
  await assert.rejects(()=>apply(master,wire,other,r,["C001"]));
  const changedWire={...wire,"clips/C001.wav":Buffer.from(wire["clips/C001.wav"])};changedWire["clips/C001.wav"][50]^=1;
  await assert.rejects(()=>review(changedWire,ready));
  const wrongReport=structuredClone(r);wrongReport.approvalId="0".repeat(64);
  await assert.rejects(()=>apply(master,wire,ready,wrongReport,["C001"]));
  const result=await apply(master,wire,ready,r,["C001"]);
  const wrongAudio=Buffer.from(result.audio);wrongAudio[wrongAudio.length-13]^=1;
  await assert.rejects(()=>undo(wrongAudio,result.undoEntries));
});

test("actual CLI: independent PCM checks, retry and inverse without source/exchange",async t=>{
  const arena=await mkdtemp(join(tmpdir(),"cue-e2e-"));t.after(()=>rm(arena,{recursive:true,force:true}));
  async function cmd(args,ok=true) {
    const r=spawnSync(process.execPath,[cliFile,...args],{cwd:arena,encoding:"utf8",timeout:15000});
    if(ok)assert.equal(r.status,0,r.stderr);else assert.notEqual(r.status,0);
    return r;
  }
  await writeFile(join(arena,"source.wav"),master);await writeFile(join(arena,"labels.txt"),labels);
  await writeFile(join(arena,"returned.zip"),await readFile(join(EX,"returns-fault.zip")));
  await cmd(["send","--master","source.wav","--labels","labels.txt","--pre-frames","6000","--post-frames","6000","--out","exchange.zip"]);
  const encoded=decodeZip(await readFile(join(arena,"exchange.zip")));
  equal(pcm(encoded["clips/C001.wav"]),pcm(master).subarray(42000*4,102000*4),"sent clip has exact sample window");
  await cmd(["review","--exchange","exchange.zip","--returns","returned.zip","--out","review.json"]);
  const args=["apply","--master","source.wav","--exchange","exchange.zip","--returns","returned.zip","--review","review.json"];
  await cmd([...args,"--select","C002","--out","job"],false);
  await assert.rejects(()=>access(join(arena,"job")));
  await cmd([...args,"--select","C001","--out","job"]);
  const fixed=await readFile(join(arena,"job","repaired.wav"));
  equal(fixed,whole(master,expectedPCM(pcm(master),["C001"])),"CLI hand edit preserves every unselected sample, header and metadata byte");
  const fixedHash=sha(fixed);
  await cmd([...args,"--select","C001","--out","job"],false);
  assert.equal(sha(await readFile(join(arena,"job","repaired.wav"))),fixedHash);
  // Only these two files are available to the restoring process in a fresh directory.
  await mkdir(join(arena,"offline"));
  await writeFile(join(arena,"offline","render.wav"),fixed);
  await rename(join(arena,"job","undo.zip"),join(arena,"offline","inverse.zip"));
  for(const n of ["source.wav","labels.txt","returned.zip","exchange.zip","review.json"])await unlink(join(arena,n));
  await rm(join(arena,"job"),{recursive:true});
  assert.deepEqual((await readdir(arena)).sort(),["offline"]);
  await cmd(["undo","--audio","offline/render.wav","--patch","offline/inverse.zip","--out","offline/restored.wav"]);
  const undoFile=await readFile(join(arena,"offline","restored.wav"));
  equal(undoFile,master,"all bytes, not just decoded PCM");
  await externalOracle(t,"FFmpeg independently decodes CLI workprint, repair and restored stereo PCM",()=>{
    equal(ff(encoded["clips/C001.wav"]),ff(master).subarray(42000*4,102000*4),"FFmpeg reopened sent clip and exact sample window");
    equal(ff(fixed),expectedPCM(ff(master),["C001"]),"FFmpeg sample decode equals hand edit at every channel/frame across entire six seconds");
    equal(ff(undoFile),ff(master),"restored as playable stereo PCM");
  });
});

test("overlapping handles are checked against total ZIP size before issuing a packet",async()=>{
  const wav=tinyWav(16,40000,8000,1);
  const many=n=>Array.from({length:n},(_,i)=>(i/8000).toFixed(6)+"\t"+((i+1)/8000).toFixed(6)+"\tbeat").join("\n");
  await assert.rejects(()=>send(wav,many(4096),{}),/Too many cues/);
  // Each single-frame core is legal, but all 4,000 workprints would be 5 s.
  await assert.rejects(()=>send(wav,many(4000),{preFrames:40000,postFrames:40000}),/256 MiB/);
});

test("24-bit mono, nonzero odd pad, missing return and handles-only decisions",async t=>{
  const wav=tinyWav(24,7,8000,1);wav[wav.length-1]=0x6b;
  const wire=await send(wav,"0.000125\t0.00025\tA\n0.0005\t0.000625\tB",{preFrames:1,postFrames:1});
  const a=Buffer.from(wire["clips/C001.wav"]);a[44]^=0x80;
  const handlesOnly=await review(wire,{"clips/C001.wav":a});
  assert.deepEqual(handlesOnly.rows.map(x=>[x.status,x.eligible]),[["HANDLES_ONLY",false],["MISSING",false]]);
  a[47]^=0x43; // core frame 1 begins after one 3-byte handle frame
  const ret={"clips/C001.wav":a},r=await review(wire,ret);
  assert.equal(r.rows[0].status,"EDITED_WITH_HANDLE_CHANGES");
  const result=await apply(wav,wire,ret,r,["C001"]),expected=Buffer.from(wav);
  expected[47]^=0x43;equal(result.audio,expected,"only one byte changed in 24-bit master, not pad or handle");
  equal(await undo(result.audio,result.undoEntries),wav,"source total and odd padding preserved");
  await externalOracle(t,"FFmpeg independently decodes 24-bit mono PCM",()=>{
    const ff24=spawnSync(FFMPEG,["-hide_banner","-loglevel","error","-f","wav","-i","pipe:0","-c:a","pcm_s24le","-f","s24le","pipe:1"],{input:Buffer.from(result.audio),timeout:15000});
    assert.equal(ff24.status,0,ff24.error?.message||ff24.stderr?.toString());
    equal(ff24.stdout,expected.subarray(44,65),"external 24-bit decoder");
  });
});
