import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {send} from "../lib/core.mjs";
import {encodeZip} from "../lib/zip.mjs";

const cli=fileURLToPath(new URL("../bin/cue-return.mjs",import.meta.url));

// A tiny independent PCM fixture: two eight-frame cores with two-frame handles.
function masterWav(){
  const b=Buffer.alloc(44+32*2);
  b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);
  b.writeUInt32LE(64,40);
  for(let i=0;i<32;i++)b.writeInt16LE(i*71,44+i*2);
  return b;
}

async function setup(t,second="edited",asZip=false){
  const dir=await mkdtemp(join(tmpdir(),"cue review with spaces "));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const exchange=await send(masterWav(),"0\t0.001\tFirst\n0.002\t0.003\tSecond\n",{preFrames:2,postFrames:2});
  await writeFile(join(dir,"exchange.zip"),encodeZip(exchange));
  const entries={"clips/C001.wav":Buffer.from(exchange["clips/C001.wav"])};
  entries["clips/C001.wav"][44]^=1; // C001 starts at frame zero, without a pre-handle.
  if(second!=="missing"){
    const b=Buffer.from(exchange["clips/C002.wav"]);
    if(second==="edited")b[48]^=1; // Skip the two mono PCM16 pre-handle frames.
    if(second==="handles")b[44]^=1;
    entries["clips/C002.wav"]=second==="invalid"?b.subarray(0,b.length-2):b;
  }
  const input=asZip?"returned.zip":"returned files";
  if(asZip)await writeFile(join(dir,input),encodeZip(entries));
  else{
    await mkdir(join(dir,input));
    for(const [name,bytes] of Object.entries(entries))await writeFile(join(dir,input,name.slice(6)),bytes);
  }
  const run=(extra=[],out="review.json")=>{
    const result=spawnSync(process.execPath,[cli,"review","--exchange","exchange.zip","--returns",input,"--out",out,...extra],{
      cwd:dir,encoding:"utf8",timeout:15000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal,null);
    return result;
  };
  return {dir,run,input};
}

test("review without a requirement still succeeds and reports missing returns",async t=>{
  const {dir,run}=await setup(t,"missing");
  const result=run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,"");
  const report=JSON.parse(await readFile(join(dir,"review.json"),"utf8"));
  assert.deepEqual(report.rows.map(row=>[row.id,row.status,row.eligible]),[
    ["C001","EDITED",true],["C002","MISSING",false],
  ]);
});

test("required eligible cues accept directory or ZIP returns and produce a report usable by apply",async t=>{
  for(const asZip of [false,true])await t.test(asZip?"ZIP":"directory",async t=>{
    const {dir,run,input}=await setup(t,"edited",asZip);
    const ordinary=run([],"ordinary.json");
    const gated=run(["--require-eligible"," C002, C001 "],"gated.json");
    assert.equal(ordinary.status,0,ordinary.stderr);
    assert.equal(gated.status,0,gated.stderr);
    assert.equal(gated.stderr,"");
    assert.deepEqual(await readFile(join(dir,"gated.json")),await readFile(join(dir,"ordinary.json")));
    assert.deepEqual({...JSON.parse(gated.stdout),output:"ordinary.json"},JSON.parse(ordinary.stdout));
    const report=JSON.parse(await readFile(join(dir,"gated.json"),"utf8"));
    assert.equal(report.schema,"cue-return/review/1");
    assert.match(report.approvalId,/^[a-f0-9]{64}$/);
    await writeFile(join(dir,"master.wav"),masterWav());
    const applied=spawnSync(process.execPath,[cli,"apply","--master","master.wav","--exchange","exchange.zip",
      "--returns",input,"--review","gated.json","--select","C001,C002","--out","approved repair"],{
      cwd:dir,encoding:"utf8",timeout:15000,
    });
    assert.ifError(applied.error);
    assert.equal(applied.status,0,applied.stderr);
    const expected=masterWav();
    expected[44]^=1; // First core starts at master frame zero.
    expected[44+16*2]^=1; // Second core starts at master frame sixteen.
    assert.deepEqual(await readFile(join(dir,"approved repair","repaired.wav")),expected);
  });
});

for(const [second,status] of [["missing","MISSING"],["invalid","INVALID"],["unchanged","UNCHANGED"],["handles","HANDLES_ONLY"]]){
  test("required "+status+" cue exits 3 after saving its complete review",async t=>{
    const {dir,run}=await setup(t,second);
    const ordinary=run([],"ordinary.json");
    assert.equal(ordinary.status,0,ordinary.stderr);
    const gated=run(["--require-eligible","C001,C002"]);
    assert.equal(gated.status,3,gated.stderr);
    assert.ok(gated.stderr.includes("C002 ("+status+")"),gated.stderr);
    assert.match(gated.stderr,/Review saved to review\.json/);
    assert.deepEqual(await readFile(join(dir,"review.json")),await readFile(join(dir,"ordinary.json")));
    assert.deepEqual({...JSON.parse(gated.stdout),output:"ordinary.json"},JSON.parse(ordinary.stdout));
    const partial=run(["--require-eligible","C001"],"partial.json");
    assert.equal(partial.status,0,partial.stderr);
    assert.equal(partial.stderr,"");
  });
}

test("unknown, duplicate and empty required IDs fail without publishing output",async t=>{
  const {dir,run}=await setup(t);
  for(const ids of ["C003","C001,C003","C001,C001","C001, C001","C001,",",C001"," ",""]){
    const result=run(["--require-eligible",ids]);
    assert.equal(result.status,2,ids+": "+result.stderr);
    assert.equal(result.stdout,"");
    await assert.rejects(readFile(join(dir,"review.json")),{code:"ENOENT"});
  }
  assert.deepEqual((await readdir(dir)).sort(),["exchange.zip","returned files"]);
});

test("an existing destination wins over the eligibility exit code and is never overwritten",async t=>{
  const {dir,run}=await setup(t,"missing");
  await writeFile(join(dir,"review.json"),"keep this previous review\n");
  const result=run(["--require-eligible","C002"]);
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stderr,/Destination already exists/);
  assert.equal(result.stdout,"");
  assert.equal(await readFile(join(dir,"review.json"),"utf8"),"keep this previous review\n");
  assert.deepEqual((await readdir(dir)).sort(),["exchange.zip","returned files","review.json"]);
});

test("CLI help explains the opt-in eligibility check and its exit code",()=>{
  const result=spawnSync(process.execPath,[cli,"--help"],{encoding:"utf8",timeout:15000});
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/--require-eligible C001,C002/);
  assert.match(result.stdout,/exits 3/);
});
