/** Offline, sample-frame accurate PCM repair exchange. No audio resampling or external services. */
import {limits as zipLimits} from "./zip.mjs";
const enc=new TextEncoder(), dec=new TextDecoder("utf-8",{fatal:true});
const U32=0xffffffff, MAX_CUES=zipLimits.files-1;
const FORMAT_KEYS=["sampleRate","channels","bits","blockAlign"];
const require_=(v,msg)=>{if(!v)throw new Error(msg)};
const isUint=v=>v instanceof Uint8Array;
const uint=(x)=>Number.isSafeInteger(x)&&x>=0;
const digestClaim=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const idFor=i=>"C"+String(i+1).padStart(3,"0");
const fileFor=id=>"clips/"+id+".wav";
const four=(a,i)=>String.fromCharCode(...a.subarray(i,i+4));
const jsonBytes=x=>enc.encode(JSON.stringify(x,null,2)+"\n");
const unpack=(e,k)=>{require_(e&&isUint(e[k]),"Missing archive member: "+k);return JSON.parse(dec.decode(e[k]))};
const eq=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const equalFormat=(a,b)=>a&&b&&FORMAT_KEYS.every(k=>a[k]===b[k]);
function keyOrder(o){
  if(Array.isArray(o)) return o.map(keyOrder);
  if(o!==null&&typeof o==="object"){
    const out=Object.create(null);
    for(const k of Object.keys(o).sort())out[k]=keyOrder(o[k]);return out;
  }
  return o;
}
const canon=x=>JSON.stringify(keyOrder(x));
export async function sha256(bytes){
  require_(isUint(bytes),"Expected Uint8Array.");
  require_(globalThis.crypto?.subtle,"SHA-256 needs Node 22+ or a secure browser context (localhost/HTTPS).");
  const h=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,"0")).join("");
}
function fmtSafe(f){
  return f&&uint(f.sampleRate)&&f.sampleRate>0&&f.sampleRate<=768000&&[1,2].includes(f.channels)
    &&[16,24].includes(f.bits)&&f.blockAlign===f.channels*f.bits/8;
}
/** Parse uncompressed, little-endian RIFF/WAVE. data is a view, never mutated. */
export function parseWav(b){
  require_(isUint(b)&&b.length>=44,"Not a complete RIFF/WAVE file.");
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  require_(four(b,0)==="RIFF"&&four(b,8)==="WAVE","Only little-endian RIFF/WAVE is supported (not RF64/RIFX).");
  require_(v.getUint32(4,true)===b.length-8,"RIFF size mismatch or trailing bytes.");
  let format=null,dataOffset=-1,dataLength=0;
  for(let p=12;p<b.length;){
    require_(p+8<=b.length,"Truncated RIFF chunk header.");
    const id=four(b,p),n=v.getUint32(p+4,true),begin=p+8,end=begin+n,next=end+(n%2);
    require_(next<=b.length,"Truncated RIFF chunk or missing pad byte: "+id);
    if(id==="fmt "){
      require_(!format&&(n===16||(n===18&&v.getUint16(begin+16,true)===0)),"Duplicate/extended or malformed fmt chunk.");
      require_(v.getUint16(begin,true)===1,"Only integer PCM format code 1 is supported.");
      format={sampleRate:v.getUint32(begin+4,true),channels:v.getUint16(begin+2,true),
              bits:v.getUint16(begin+14,true),blockAlign:v.getUint16(begin+12,true)};
      require_(fmtSafe(format)&&v.getUint32(begin+8,true)===format.sampleRate*format.blockAlign,
        "Expected mono/stereo, 16/24-bit integer PCM with consistent alignment and byte rate.");
    } else if(id==="data"){
      require_(format&&dataOffset===-1,"Missing fmt before data or duplicate data chunk.");
      require_(n>0&&n%format.blockAlign===0,"PCM data must contain complete, nonempty frames.");
      dataOffset=begin;dataLength=n;
    } else if(id==="slnt"||id==="ds64"||(id==="LIST"&&n>=4&&four(b,begin)==="wavl")){
      throw new Error("Segmented/RF64 waveform data is unsupported.");
    }
    p=next;
  }
  require_(format&&dataOffset>=0,"Missing fmt or data chunk.");
  return {format,frames:dataLength/format.blockAlign,dataOffset,dataLength,data:b.subarray(dataOffset,dataOffset+dataLength)};
}
function wave(data,f){
  require_(data.length>0&&data.length%f.blockAlign===0&&36+data.length+(data.length%2)<=U32,"Clip too large or misaligned.");
  const b=new Uint8Array(44+data.length+(data.length%2)),v=new DataView(b.buffer);
  for(const [i,id] of [[0,"RIFF"],[8,"WAVE"],[12,"fmt "],[36,"data"]]) b.set(enc.encode(id),i);
  v.setUint32(4,b.length-8,true);v.setUint32(16,16,true);v.setUint16(20,1,true);
  v.setUint16(22,f.channels,true);v.setUint32(24,f.sampleRate,true);v.setUint32(28,f.sampleRate*f.blockAlign,true);
  v.setUint16(32,f.blockAlign,true);v.setUint16(34,f.bits,true);v.setUint32(40,data.length,true);b.set(data,44);
  return b;
}
function timeParts(s){
  require_(/^[0-9]{1,15}(?:\.[0-9]{1,30})?$/.test(s),"Time must be non-negative decimal seconds (no exponent): "+s);
  const [a,b=""]=s.split(".");const den=10n**BigInt(b.length);return {num:BigInt(a)*den+BigInt(b||"0"),den};
}
function frameAt(s,rate,frames){
  const {num,den}=timeParts(s), value=num*BigInt(rate);
  require_(value<=BigInt(frames)*den,"Cue time extends beyond the master duration: "+s);
  return Number((2n*value+den)/(2n*den)); // nearest integer frame, exact half rounds up
}
function noOverlaps(cues){
  const byStart=[...cues].sort((a,b)=>a.start-b.start||a.end-b.end);
  for(let i=1;i<byStart.length;i++)require_(byStart[i].start>=byStart[i-1].end,"Overlapping core ranges: "+byStart[i-1].id+" / "+byStart[i].id);
}
function regions(text,rate,frames,preFrames,postFrames){
  require_(typeof text==="string"&&text.length<=4_000_000,"Expected a UTF-8 Audacity labels table, at most 4M characters.");
  const cues=[];
  for(const [i,line] of text.replace(/^\uFEFF/,"").split(/\r\n|\n|\r/).entries()){
    if(line.trim()==="")continue;
    const a=line.split("\t");
    require_(a.length===3,"Line "+(i+1)+": expected start<TAB>end<TAB>label; spectral label rows are unsupported.");
    const label=a[2];require_(label.trim().length>0&&label.length<=1024&&!/[\x00-\x1f\x7f]/.test(label),"Line "+(i+1)+": empty, long or invalid label.");
    const start=frameAt(a[0].trim(),rate,frames),end=frameAt(a[1].trim(),rate,frames);
    require_(end>start,"Line "+(i+1)+": point/empty/reversed region after frame rounding.");
    const id=idFor(cues.length),pre=Math.min(preFrames,start),post=Math.min(postFrames,frames-end);
    cues.push({id,label,start,end,pre,post,clipStart:start-pre,clipEnd:end+post,file:fileFor(id)});
    require_(cues.length<=MAX_CUES,"Too many cues (maximum "+MAX_CUES+").");
  }
  require_(cues.length,"No Audacity region labels found.");noOverlaps(cues);return cues;
}
function bounds(c,m,i){
  require_(c&&c.id===idFor(i)&&c.file===fileFor(c.id)&&typeof c.label==="string"&&c.label.trim()&&c.label.length<=1024
   &&[c.start,c.end,c.pre,c.post,c.clipStart,c.clipEnd].every(uint)
   &&c.end>c.start&&c.end<=m.frames&&c.pre===Math.min(c.start,m.preFrames)
   &&c.post===Math.min(m.frames-c.end,m.postFrames)&&c.clipStart===c.start-c.pre&&c.clipEnd===c.end+c.post
   &&digestClaim(c.clipSha256),"Malformed cue metadata at row "+(i+1));
}
/** Sender packet. The only audio sent is the union of requested clips with handles, as separate WAVs. */
export async function send(masterBytes,labelsText,{preFrames=0,postFrames=0}={}){
  require_(uint(preFrames)&&uint(postFrames),"Handles must be non-negative integer frame counts.");
  const w=parseWav(masterBytes),f=w.format,cues=regions(labelsText,f.sampleRate,w.frames,preFrames,postFrames),entries=Object.create(null);
  // Do not allocate thousands of overlapping handle windows before discovering
  // the outgoing packet can never fit its STORE transport. Sizes are exact:
  // ZIP local+central headers, both filenames, WAV pad, JSON and end record.
  const placeholder="0".repeat(64);
  const m={schema:"cue-return/exchange/1",masterSha256:placeholder,masterBytes:masterBytes.length,
    frames:w.frames,format:f,preFrames,postFrames,cues};
  const entrySize=(name,n)=>76+2*enc.encode(name).length+n;
  let total=22;
  for(const c of cues){
    c.clipSha256=placeholder;
    const n=(c.clipEnd-c.clipStart)*f.blockAlign;
    total+=entrySize(c.file,44+n+(n%2));
  }
  total+=entrySize("exchange.json",jsonBytes({...m,exchangeId:placeholder}).length);
  require_(total<=zipLimits.bytes,"Exchange with requested handles exceeds 256 MiB; shorten handles or split the cue set.");
  for(const c of cues){
    const clip=wave(w.data.subarray(c.clipStart*f.blockAlign,c.clipEnd*f.blockAlign),f);
    c.clipSha256=await sha256(clip); entries[c.file]=clip;
  }
  m.masterSha256=await sha256(masterBytes);
  m.exchangeId=await sha256(enc.encode(canon(m)));entries["exchange.json"]=jsonBytes(m);return entries;
}
async function readExchange(entries){
  const m=unpack(entries,"exchange.json"), {exchangeId,...body}=m;
  require_(m.schema==="cue-return/exchange/1"&&fmtSafe(m.format)&&uint(m.frames)&&m.frames>0
    &&uint(m.masterBytes)&&m.masterBytes>=44&&uint(m.preFrames)&&uint(m.postFrames)
    &&digestClaim(m.masterSha256)&&Array.isArray(m.cues)&&m.cues.length>0&&m.cues.length<=MAX_CUES,
    "Unsupported or malformed exchange manifest.");
  require_(await sha256(enc.encode(canon(body)))===exchangeId,"Exchange manifest hash mismatch.");
  const allowed=new Set(["exchange.json"]),clips=[];
  for(const [i,c] of m.cues.entries()){
    bounds(c,m,i);allowed.add(c.file);
    require_(isUint(entries[c.file])&&await sha256(entries[c.file])===c.clipSha256,"Workprint hash mismatch: "+c.id);
    const w=parseWav(entries[c.file]);require_(equalFormat(w.format,m.format)&&w.frames===c.clipEnd-c.clipStart,"Workprint format/length mismatch: "+c.id);clips.push(w);
  }
  noOverlaps(m.cues);
  require_(Object.keys(entries).every(x=>allowed.has(x)),"Unexpected member in exchange archive.");
  return {m,clips};
}
function frameDiffs(a,b,bs,pre,n){
  let changedCoreFrames=0,changedHandleFrames=0,firstChangedCoreFrame=null,lastChangedCoreFrame=null;
  for(let i=0;i<a.length;i+=bs){
    let same=true;for(let j=0;j<bs;j++)if(a[i+j]!==b[i+j]){same=false;break}
    if(same)continue;
    const frame=i/bs;
    if(frame>=pre&&frame<pre+n){
      const corePos=frame-pre;
      if(firstChangedCoreFrame===null)firstChangedCoreFrame=corePos;
      lastChangedCoreFrame=corePos;changedCoreFrames++;
    }else changedHandleFrames++;
  }
  return {changedCoreFrames,changedHandleFrames,firstChangedCoreFrame,lastChangedCoreFrame};
}
async function inspect(entries,returns){
  const {m,clips}=await readExchange(entries);
  require_(returns&&typeof returns==="object"&&!Array.isArray(returns),"Expected return file entries.");
  const allowed=new Set(["exchange.json",...m.cues.map(c=>c.file)]);
  for(const n of Object.keys(returns))require_(allowed.has(n)&&isUint(returns[n]),"Unknown/misnamed return member: "+n);
  if(Object.hasOwn(returns,"exchange.json"))require_(eq(entries["exchange.json"],returns["exchange.json"]),"Return includes a different exchange manifest.");
  const rows=[],returned=new Map();
  for(const [i,c] of m.cues.entries()){
    const bytes=returns[c.file], original=clips[i];
    const row={id:c.id,label:c.label,start:c.start,end:c.end,pre:c.pre,post:c.post,file:c.file,
      expectedFrames:c.clipEnd-c.clipStart,actualFrames:null,expectedFormat:m.format,actualFormat:null,
      changedCoreFrames:null,changedHandleFrames:null,firstChangedCoreFrame:null,lastChangedCoreFrame:null,
      returnedSha256:null,eligible:false,status:"MISSING",reasons:[]};
    if(!bytes){row.reasons.push("No returned WAV for this cue.");rows.push(row);continue}
    row.returnedSha256=await sha256(bytes);
    let cur;
    try{cur=parseWav(bytes)}catch(e){row.status="INVALID";row.reasons.push(e.message);rows.push(row);continue}
    row.actualFormat=cur.format;row.actualFrames=cur.frames;
    if(!equalFormat(cur.format,m.format))row.reasons.push("Rate, channels, sample width or block alignment differs.");
    if(cur.frames!==row.expectedFrames)row.reasons.push("Returned duration differs from the workprint (including handles).");
    if(row.reasons.length){row.status="INVALID";rows.push(row);continue}
    Object.assign(row,frameDiffs(original.data,cur.data,m.format.blockAlign,c.pre,c.end-c.start));
    row.eligible=row.changedCoreFrames>0;
    row.status=row.eligible?(row.changedHandleFrames?"EDITED_WITH_HANDLE_CHANGES":"EDITED"):(row.changedHandleFrames?"HANDLES_ONLY":"UNCHANGED");
    if(row.changedHandleFrames)row.reasons.push("Handle edits are context only and will be discarded.");
    if(!row.eligible)row.reasons.push("No changed core frames to apply.");
    returned.set(c.id,cur);rows.push(row);
  }
  const r={schema:"cue-return/review/1",exchangeId:m.exchangeId,rows};
  r.approvalId=await sha256(enc.encode(canon(r)));
  return {r,m,clips,returned};
}
export async function review(exchangeEntries,returnedEntries){return (await inspect(exchangeEntries,returnedEntries)).r}
/** Recompute the approval and copy ONLY the selected cue cores into a clone of the whole master byte array. */
export async function apply(masterBytes,exchangeEntries,returnedEntries,approvedReport,selectedIds){
  const {r,m,clips,returned}=await inspect(exchangeEntries,returnedEntries);
  require_(approvedReport&&canon(approvedReport)===canon(r),"Stale or changed approval. Review these exact returns again.");
  require_(Array.isArray(selectedIds)&&selectedIds.length>0&&new Set(selectedIds).size===selectedIds.length,"Select one or more distinct eligible cue IDs.");
  const selected=new Set(selectedIds);
  require_([...selected].every(id=>r.rows.some(row=>row.id===id&&row.eligible)),"Selection includes a missing, unchanged, invalid or unknown cue.");
  require_(isUint(masterBytes)&&masterBytes.length===m.masterBytes&&await sha256(masterBytes)===m.masterSha256,"Original master SHA-256 mismatch.");
  const master=parseWav(masterBytes),bs=m.format.blockAlign;
  require_(equalFormat(master.format,m.format)&&master.frames===m.frames,"Master format differs from the reviewed exchange.");
  const audio=new Uint8Array(masterBytes), undoEntries=Object.create(null),spans=[];
  for(const [i,c] of m.cues.entries()){
    require_(eq(master.data.subarray(c.clipStart*bs,c.clipEnd*bs),clips[i].data),"Workprint PCM differs from original master: "+c.id);
    if(!selected.has(c.id))continue;
    const pos=master.dataOffset+c.start*bs,len=(c.end-c.start)*bs;
    const old=masterBytes.slice(pos,pos+len), bytes=returned.get(c.id).data.subarray(c.pre*bs,c.pre*bs+len);
    const file="original/"+c.id+".pcm";
    // Uint8Array.slice must own its backing bytes even if masterBytes is a Node Buffer.
    undoEntries[file]=new Uint8Array(old);
    spans.push({id:c.id,start:c.start,end:c.end,file,oldSha256:await sha256(undoEntries[file]),newSha256:await sha256(bytes)});
    audio.set(bytes,pos);
  }
  const receipt={schema:"cue-return/patch/1",exchangeId:m.exchangeId,approvalId:r.approvalId,
    masterSha256:m.masterSha256,repairedSha256:await sha256(audio),masterBytes:masterBytes.length,format:m.format,spans};
  undoEntries["patch.json"]=jsonBytes(receipt);
  return {audio,undoEntries,receipt};
}
export async function undo(repairedBytes,undoEntries){
  const p=unpack(undoEntries,"patch.json");
  require_(p&&p.schema==="cue-return/patch/1"&&Array.isArray(p.spans)&&p.spans.length>0&&p.spans.length<=MAX_CUES
    &&digestClaim(p.masterSha256)&&digestClaim(p.repairedSha256)&&digestClaim(p.approvalId)&&digestClaim(p.exchangeId),"Invalid inverse patch.");
  require_(isUint(repairedBytes)&&repairedBytes.length===p.masterBytes&&await sha256(repairedBytes)===p.repairedSha256,"Repaired audio SHA-256 mismatch.");
  const w=parseWav(repairedBytes);require_(equalFormat(w.format,p.format),"Patch format mismatch.");
  const bs=w.format.blockAlign,restored=new Uint8Array(repairedBytes),files=new Set(["patch.json"]);
  for(const s of p.spans){
    require_(s&&/^C[0-9]{3,4}$/.test(s.id)&&s.file==="original/"+s.id+".pcm"&&!files.has(s.file)
      &&uint(s.start)&&uint(s.end)&&s.end>s.start&&s.end<=w.frames&&digestClaim(s.oldSha256)&&digestClaim(s.newSha256),"Invalid inverse span.");
    files.add(s.file);const old=undoEntries[s.file],b=s.start*bs,e=s.end*bs;
    require_(isUint(old)&&old.length===e-b&&await sha256(old)===s.oldSha256,"Missing or corrupt inverse PCM: "+s.id);
    require_(await sha256(w.data.subarray(b,e))===s.newSha256,"Unexpected PCM in repaired span: "+s.id);
    restored.set(old,w.dataOffset+b);
  }
  noOverlaps(p.spans);
  require_(Object.keys(undoEntries).every(x=>files.has(x)),"Unexpected inverse patch member.");
  require_(await sha256(restored)===p.masterSha256,"Inverse patch did not restore the original file hash.");
  return restored;
}