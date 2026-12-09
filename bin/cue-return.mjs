#!/usr/bin/env node
/** Offline Cue Return command line. Refuses to replace any prior handoff. */
import {promises as fs} from "node:fs";
import path from "node:path";
import {send,review,apply,undo} from "../lib/core.mjs";
import {decodeZip,encodeZip} from "../lib/zip.mjs";

const usage=`Cue Return Studio — sender and editor exchange (Node 22+)
  send   --master FILE.wav --labels REGIONS.txt [--pre-frames N --post-frames N] --out exchange.zip
  review --exchange exchange.zip --returns FOLDER_OR_ZIP --out review.json [--require-eligible C001,C002]
  apply  --master FILE.wav --exchange exchange.zip --returns FOLDER_OR_ZIP --review review.json --select C001,C002 --out NEW_FOLDER
  undo   --audio repaired.wav --patch undo.zip --out restored.wav
Returned folder: flat C001.wav, C002.wav… or clips/C001.wav and optional original exchange.json.
Output names must be new. Put outputs on a filesystem supporting hard links. Review JSON is not a digital signature.
Review normally exits 0 after writing diagnostics. --require-eligible writes the same report,
then exits 3 if any requested cue cannot be approved. Input and output errors exit 2.`;
const options={send:[["master","labels","out"],["pre-frames","post-frames"]],review:[["exchange","returns","out"],["require-eligible"]],
 apply:[["master","exchange","returns","review","select","out"],[]],undo:[["audio","patch","out"],[]]};
function args(argv){
  if(!argv.length||argv.includes("--help")||argv.includes("-h")){console.log(usage);return null}
  const [op,...rest]=argv,o=Object.create(null);if(!Object.hasOwn(options,op))throw Error("Unknown command. Use --help.");
  if(rest.length%2)throw Error("Options must use --name VALUE pairs.");
  const [must,optional]=options[op],allowed=new Set([...must,...optional]);
  for(let i=0;i<rest.length;i+=2){const k=rest[i].slice(2),v=rest[i+1];if(!rest[i].startsWith("--")||!allowed.has(k)||Object.hasOwn(o,k)||!v)throw Error("Unexpected, duplicate or empty option: "+rest[i]);o[k]=v}
  for(const key of must)if(!Object.hasOwn(o,key))throw Error("Missing required option --"+key);
  return {op,o};
}
function count(v){if(v===undefined)return 0;if(!/^(?:0|[1-9]\d*)$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error("Use non-negative, safe integer frame counts.");return Number(v)}
async function zip(path){return decodeZip(await fs.readFile(path))}
async function returns(input){
  const info=await fs.lstat(input);if(info.isSymbolicLink())throw Error("Do not follow linked return paths.");
  if(info.isFile())return zip(input);
  if(!info.isDirectory())throw Error("Expected a return directory or ZIP.");
  const entries=Object.create(null);
  async function scan(dir,inner){
    for(const e of await fs.readdir(dir,{withFileTypes:true})){
      const f=path.join(dir,e.name);
      if(e.isSymbolicLink())throw Error("Linked return member refused: "+e.name);
      if(!inner&&e.isDirectory()&&e.name==="clips"){await scan(f,true);continue}
      if(!e.isFile())throw Error("Unsupported return member: "+e.name);
      const k=/^C\d{3,4}\.wav$/.test(e.name)?"clips/"+e.name:!inner&&e.name==="exchange.json"?e.name:null;
      if(!k||Object.hasOwn(entries,k))throw Error("Unknown or duplicate return filename: "+e.name);
      entries[k]=await fs.readFile(f);
    }
  }
  await scan(input,false);return entries;
}
async function publish(dest,entries,asDirectory){
  dest=path.resolve(dest);
  const parent=path.dirname(dest),stage=await fs.mkdtemp(path.join(parent,".cue-return-"));
  const staged=[],links=[];let created=false;
  try{
    for(const [n,data] of entries){const f=path.join(stage,n);staged.push(f);await fs.writeFile(f,data,{flag:"wx"})}
    if(asDirectory){await fs.mkdir(dest);created=true}
    for(const [n] of entries){
      const f=asDirectory?path.join(dest,n):dest;
      await fs.link(path.join(stage,n),f);links.push([path.join(stage,n),f]);
    }
  }catch(e){
    // Undo only our own hard links. Never recursively delete a user directory.
    for(const [s,f] of links.reverse()){
      const a=await fs.stat(s,{bigint:true}), b=await fs.lstat(f,{bigint:true}).catch(()=>null);
      if(b&&a.dev===b.dev&&a.ino===b.ino)await fs.unlink(f);
    }
    if(created)await fs.rmdir(dest).catch(()=>{});
    if(e.code==="EEXIST")throw Error("Destination already exists; choose a new name.");
    throw e;
  }finally{
    for(const f of staged)await fs.unlink(f).catch(e=>{if(e.code!=="ENOENT")throw e});
    await fs.rmdir(stage);
  }
}
const write=async (out,bytes)=>publish(out,[["payload",bytes]],false);
const json=o=>JSON.stringify(o,null,2)+"\n";
async function main(){
  const spec=args(process.argv.slice(2));if(!spec)return;const {op,o}=spec;
  if(op==="send"){
    const labels=new TextDecoder("utf-8",{fatal:true}).decode(await fs.readFile(o.labels));
    const e=await send(await fs.readFile(o.master),labels,{preFrames:count(o["pre-frames"]),postFrames:count(o["post-frames"])});
    await write(o.out,await encodeZip(e));const m=JSON.parse(new TextDecoder().decode(e["exchange.json"]));
    console.log(json({exchangeId:m.exchangeId,cues:m.cues.length,output:o.out}));
  }else if(op==="review"){
    const r=await review(await zip(o.exchange),await returns(o.returns));
    let required=[];
    if(o["require-eligible"]!==undefined){
      const ids=o["require-eligible"].split(",").map(id=>id.trim());
      if(ids.some(id=>!id)||new Set(ids).size!==ids.length)throw Error("--require-eligible needs distinct, nonempty cue IDs.");
      const byId=new Map(r.rows.map(row=>[row.id,row]));
      for(const id of ids)if(!byId.has(id))throw Error("Unknown cue ID in --require-eligible: "+id);
      required=ids.map(id=>byId.get(id));
    }
    await write(o.out,json(r));console.log(json({approvalId:r.approvalId,rows:r.rows.map(x=>({id:x.id,status:x.status,eligible:x.eligible})),output:o.out}));
    const blocked=required.filter(row=>!row.eligible);
    if(blocked.length){
      console.error("cue-return: Required cues are not eligible: "+blocked.map(row=>row.id+" ("+row.status+")").join(", ")+". Review saved to "+o.out+".");
      process.exitCode=3;
    }
  }else if(op==="apply"){
    const ids=o.select.split(",").map(x=>x.trim());
    const r=await apply(await fs.readFile(o.master),await zip(o.exchange),await returns(o.returns),JSON.parse(await fs.readFile(o.review,"utf8")),ids);
    // Commit marker last. Any interruption before receipt.json is not a completed handoff.
    await publish(o.out,[["repaired.wav",r.audio],["undo.zip",await encodeZip(r.undoEntries)],["receipt.json",json(r.receipt)]],true);
    console.log(json({repairedSha256:r.receipt.repairedSha256,selected:ids,output:o.out}));
  }else{
    const b=await undo(await fs.readFile(o.audio),await zip(o.patch));await write(o.out,b);console.log(json({restored:true,output:o.out}));
  }
}
main().catch(e=>{console.error("cue-return: "+e.message);process.exitCode=2});
