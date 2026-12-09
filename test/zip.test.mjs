import test from 'node:test';import assert from 'node:assert/strict';
import {encodeZip,decodeZip} from '../lib/zip.mjs';
import {send,review} from '../lib/core.mjs';
const b=Uint8Array.from([1,2,3]);
test('deterministic exchange and CRC',()=>{const x=encodeZip({'b.bin':b,'a.json':b}),y=encodeZip({'a.json':b,'b.bin':b});assert.deepEqual(x,y);assert.deepEqual(decodeZip(x)['a.json'],b);x[36]^=4;assert.throws(()=>decodeZip(x));});
test('unsafe names and collisions refused on packaging',()=>{for(const n of ['../../dir','/hello','foo\\bar','x/../y','a:NUL','X/aux.wav','x.'])assert.throws(()=>encodeZip({[n]:b}));assert.throws(()=>encodeZip({'ab':b,'AB':b}));});
test('truncated ZIP, forged counts and unclaimed trailing bytes rejected',()=>{const x=encodeZip({'a':b});assert.throws(()=>decodeZip(x.slice(0,-1)));const y=x.slice();y[y.length-12]=3;assert.throws(()=>decodeZip(y));assert.throws(()=>decodeZip(new Uint8Array([...x,0])));});

test('Unicode member names retain their exact spelling, including a leading BOM',()=>{
  const names=['\uFEFFclips/C001.wav','clips/\uFEFFC002.wav','音声/Été🎵.wav','\uFFFD.wav'];
  const decoded=decodeZip(encodeZip(Object.fromEntries(names.map(name=>[name,b]))));
  assert.deepEqual(Object.keys(decoded).sort(),names.sort());
  for(const name of names)assert.deepEqual(decoded[name],b);
});

test('unpaired surrogates are rejected before UTF-8 can replace or collide names',()=>{
  for(const name of ['\uD800.wav','\uDC00.wav','x\uD800y.wav','x\uDC00y.wav','\uD800\uD800.wav','\uDC00\uD800.wav']) {
    assert.throws(()=>encodeZip({[name]:b}),/unsafe or unsupported member name/);
  }
  assert.throws(()=>encodeZip({'\uD800.wav':b,'\uFFFD.wav':b}),/unsafe or unsupported member name/);
});

test('Unicode normalization and case collisions remain rejected',()=>{
  assert.throws(()=>encodeZip({'é.wav':b,'e\u0301.wav':b}),/duplicate member/);
  assert.throws(()=>encodeZip({'É.wav':b,'é.wav':b}),/duplicate member/);
});

test('a BOM-prefixed return name cannot impersonate the issued cue',async()=>{
  // Two independent mono PCM frames; no external decoder or binary fixture needed.
  const master=Buffer.alloc(48);
  master.write('RIFF',0);master.writeUInt32LE(40,4);master.write('WAVEfmt ',8);
  master.writeUInt32LE(16,16);master.writeUInt16LE(1,20);master.writeUInt16LE(1,22);
  master.writeUInt32LE(8000,24);master.writeUInt32LE(16000,28);
  master.writeUInt16LE(2,32);master.writeUInt16LE(16,34);
  master.write('data',36);master.writeUInt32LE(4,40);
  const exchange=await send(master,'0\t0.00025\tCue');
  const edited=exchange['clips/C001.wav'].slice();edited[44]=1;
  const valid=decodeZip(encodeZip({'clips/C001.wav':edited}));
  assert.equal((await review(exchange,valid)).rows[0].eligible,true);
  const misnamed=decodeZip(encodeZip({'\uFEFFclips/C001.wav':edited}));
  await assert.rejects(()=>review(exchange,misnamed),/Unknown\/misnamed return member/);
});
