import test from 'node:test';import assert from 'node:assert/strict';
import {encodeZip,decodeZip} from '../lib/zip.mjs';
const b=Uint8Array.from([1,2,3]);
test('deterministic exchange and CRC',()=>{const x=encodeZip({'b.bin':b,'a.json':b}),y=encodeZip({'a.json':b,'b.bin':b});assert.deepEqual(x,y);assert.deepEqual(decodeZip(x)['a.json'],b);x[36]^=4;assert.throws(()=>decodeZip(x));});
test('unsafe names and collisions refused on packaging',()=>{for(const n of ['../../dir','/hello','foo\\bar','x/../y','a:NUL','X/aux.wav','x.'])assert.throws(()=>encodeZip({[n]:b}));assert.throws(()=>encodeZip({'ab':b,'AB':b}));});
test('truncated ZIP, forged counts and unclaimed trailing bytes rejected',()=>{const x=encodeZip({'a':b});assert.throws(()=>decodeZip(x.slice(0,-1)));const y=x.slice();y[y.length-12]=3;assert.throws(()=>decodeZip(y));assert.throws(()=>decodeZip(new Uint8Array([...x,0])));});
