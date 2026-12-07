/* Deterministic, bounded STORE-only transport; no filesystem extraction or dependencies. */
// A leading U+FEFF is part of a member name, not a text-file BOM to discard.
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", {fatal:true,ignoreBOM:true});
export const limits = Object.freeze({ bytes: 256 * 1024 * 1024, files: 4096 });
const table = Uint32Array.from({length:256}, (_, i) => {
  let v=i; for(let j=0;j<8;j++) v=(v>>>1)^((v&1)?0xedb88320:0); return v>>>0;
});
const crc = bytes => { let v=0xffffffff; for(const b of bytes) v=(v>>>8)^table[(v^b)&255]; return (~v)>>>0; };
function fail(s){ throw new Error("Invalid handoff ZIP: "+s); }
function nameCheck(name){
  // TextEncoder replaces lone surrogates; refuse names that cannot round-trip.
  if(typeof name!=="string" || !name || enc.encode(name).length>350 || dec.decode(enc.encode(name))!==name || /[\\:\x00-\x1f\x7f]/.test(name) ||
    name.split("/").some(n=>!n || n==="." || n===".." || /[. ]$/.test(n) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n))) fail("unsafe or unsupported member name");
}
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function newView(n){const b=new Uint8Array(n);return [b,dv(b)];}
function totalLen(list){return list.reduce((s,x)=>s+x.length,0);}
function join(list){const n=totalLen(list);if(n>limits.bytes) fail("over 256 MiB");const b=new Uint8Array(n);let i=0;for(const x of list){b.set(x,i);i+=x.length;}return b;}
export function encodeZip(entries){
  const names=Object.keys(entries).sort(), seen=new Set();if(!names.length||names.length>limits.files) fail("member count");
  let offset=0;const parts=[],central=[];
  for(const name of names){
    nameCheck(name); const folded=name.normalize("NFC").toLowerCase();if(seen.has(folded))fail("duplicate member");seen.add(folded);
    const payload=entries[name];if(!(payload instanceof Uint8Array))fail("expected Uint8Array");
    const hex=crc(payload), label=enc.encode(name),n=payload.length;
    if(offset+30+label.length+n>limits.bytes)fail("over 256 MiB");
    const [local,lv]=newView(30);lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,2048,true);lv.setUint16(12,0x21,true);
    lv.setUint32(14,hex,true);lv.setUint32(18,n,true);lv.setUint32(22,n,true);lv.setUint16(26,label.length,true);
    const [c,cv]=newView(46);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,2048,true);cv.setUint16(14,0x21,true);
    cv.setUint32(16,hex,true);cv.setUint32(20,n,true);cv.setUint32(24,n,true);cv.setUint16(28,label.length,true);cv.setUint32(42,offset,true);
    parts.push(local,label,payload);central.push(c,label);offset+=30+label.length+n;
  }
  const [e,v]=newView(22);v.setUint32(0,0x06054b50,true);v.setUint16(8,names.length,true);v.setUint16(10,names.length,true);v.setUint32(12,totalLen(central),true);v.setUint32(16,offset,true);
  return join([...parts,...central,e]);
}
export function decodeZip(input){
  const b=input instanceof Uint8Array?input:new Uint8Array(input);
  if(b.length<22||b.length>limits.bytes)fail("bad size");
  const v=dv(b),d=(i)=>v.getUint32(i,true),w=(i)=>v.getUint16(i,true),end=b.length-22;
  if(d(end)!==0x06054b50||w(end+4)||w(end+6)||w(end+20)||w(end+8)!==w(end+10))fail("not a single-volume comment-free handoff");
  const count=w(end+10),begin=d(end+16);if(!count||count>limits.files||begin+d(end+12)!==end)fail("invalid central directory");
  const out=Object.create(null),seen=new Set();let c=begin,l=0;
  for(let i=0;i<count;i++){
    if(c+46>end||d(c)!==0x02014b50)fail("truncated index");
    const flags=w(c+8),n=d(c+24),len=w(c+28),x=w(c+30),note=w(c+32),off=d(c+42),sum=d(c+16);
    if((flags!==0&&flags!==2048)||w(c+10)!==0||d(c+20)!==n||w(c+34)!==0||off!==l||c+46+len+x+note>end)fail("use stored, single-volume files in insertion order");
    const name=dec.decode(b.subarray(c+46,c+46+len));nameCheck(name);const folded=name.normalize("NFC").toLowerCase();if(seen.has(folded))fail("duplicate member");seen.add(folded);
    if(l+30>begin||d(l)!==0x04034b50||w(l+6)!==flags||w(l+8)!==0||d(l+14)!==sum||d(l+18)!==n||d(l+22)!==n||w(l+26)!==len)fail("header disagreement");
    const start=l+30+len+w(l+28);if(start+n>begin||dec.decode(b.subarray(l+30,l+30+len))!==name) fail("bad local name or extent");
    const payload=b.subarray(start,start+n);if(crc(payload)!==sum)fail("CRC mismatch: "+name);
    out[name]=payload;l=start+n;c+=46+len+x+note;
  }
  if(l!==begin||c!==end)fail("unclaimed payload");
  return out;
}
