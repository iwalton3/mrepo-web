(()=>{const BLOCK=64,SYNC=0x9d2b;const MASK=new Uint8Array(BLOCK);for (let i=0,r=0x1234567;i<BLOCK;i++){r=(Math.imul(r,1103515245)+12345)>>>0;MASK[i]=r>>>31;}
const check=k=>Math.imul(k^0x5bd1e995,0x2c1b3c6d)>>>16;function bits(k,out=new Uint8Array(BLOCK)){for (let i=0;i<16;i++) out[i]=(SYNC>>>(15-i))&1;for (let i=0;i<32;i++) out[16+i]=(k>>>(31-i))&1;const c=check(k);for (let i=0;i<16;i++) out[48+i]=(c>>>(15-i))&1;for (let i=0;i<BLOCK;i++) out[i]^=MASK[i];return out;}
function mark(pcm,at){const b=new Uint8Array(BLOCK);let k=-1;for (let i=0,n=pcm.length>>1;i<n;i++){const s=at+i;if (Math.floor(s/BLOCK)!==k) bits(k=Math.floor(s/BLOCK),b);pcm[2*i]=(pcm[2*i]&~1)|b[s%BLOCK];}}
function lsbs(buf,pos){const lsb=new Uint8Array(buf.length);for (let i=0;i<buf.length;i++){const v=buf[i]*(buf[i]>0?pos:32768),r=Math.round(v);if (Math.abs(v-r)>1e-3) return null;lsb[i]=r&1;}
return lsb;}
function read(buf){const lsb=lsbs(buf,32767)||lsbs(buf,32768);if (!lsb) return-1;outer:for (let o=0;o+BLOCK<=buf.length&&o<BLOCK;o++){let sync=0,k=0,c=0;for (let i=0;i<BLOCK;i++){const bit=lsb[o+i]^MASK[i];if (i<16){sync=sync<<1|bit;if (i===15&&sync!==SYNC) continue outer;}else if (i<48) k=(k<<1|bit)>>>0;else c=c<<1|bit;}
if (c===check(k)) return k*BLOCK-o+buf.length;}
return-1;}
globalThis.XmpStamp={mark,read};})();