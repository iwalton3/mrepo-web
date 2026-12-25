const ENOSYS=52,EBADF=8;function wasiStubs(getMemory){const stub=()=>ENOSYS;return{wasi_snapshot_preview1:{environ_sizes_get(count,size){const v=new DataView(getMemory().buffer);v.setUint32(count,0,true);v.setUint32(size,0,true);return 0;},environ_get:()=>0,clock_time_get(id,precision,out){new DataView(getMemory().buffer).setBigUint64(out,BigInt(Date.now())*1000000n,true);return 0;},fd_prestat_get:()=>EBADF,fd_close:stub,fd_fdstat_get:stub,fd_fdstat_set_flags:stub,fd_prestat_dir_name:stub,fd_read:stub,fd_seek:stub,fd_write:stub,path_filestat_get:stub,path_open:stub,proc_exit(code){throw new Error(`modviz.wasm exited (${code})`);},},};}
class Xmp{static async create(module){const self=new Xmp();let inst;inst=await WebAssembly.instantiate(module,wasiStubs(()=>inst.exports.memory));self._init(inst);return self;}
_init(inst){this.x=inst.exports;this.x._initialize();}
get _heap(){return this.x.memory.buffer;}
_str(ptr){const b=new Uint8Array(this._heap,ptr);const n=b.indexOf(0);return String.fromCharCode(...b.subarray(0,n)).trim();}
load(bytes){const p=this.x.mv_alloc(bytes.length);new Uint8Array(this._heap,p,bytes.length).set(bytes);const err=this.x.mv_load(p,bytes.length);this.x.mv_free(p);return err;}
info(){const x=this.x;const samples=[];for (let i=0;i<x.mv_samples();i++){samples.push({name:this._str(x.mv_sample_name(i)),len:x.mv_sample_len(i),flags:x.mv_sample_flags(i),lps:x.mv_sample_lps(i),lpe:x.mv_sample_lpe(i)});}
const instruments=[];for (let i=0;i<x.mv_instruments();i++) instruments.push(this._str(x.mv_instrument_name(i)));return{name:this._str(x.mv_name()),type:this._str(x.mv_type()),channels:x.mv_channels(),samples,instruments};}
wave(i){const n=this.x.mv_sample_len(i);if (n<=0) return new Float32Array(0);const p=this.x.mv_alloc(n*4);this.x.mv_sample_wave(i,p);const out=new Float32Array(this._heap,p,n).slice();this.x.mv_free(p);return out;}
hash(i){const p=this.x.mv_alloc(16);const ok=this.x.mv_sample_hash(i,p)===0;const hex=ok?[...new Uint8Array(this._heap,p,16)].map(b=>b.toString(16).padStart(2,"0")).join(""):null;this.x.mv_free(p);return hex;}
unload(){this.x.mv_unload();}
start(rate){return this.x.mv_start(rate);}
playFrame(){const n=this.x.mv_play_frame();if (!n) return null;return{audio:new Int16Array(this._heap,this.x.mv_buffer(),n*2),state:new Int32Array(this._heap,this.x.mv_state(),this.x.mv_channels()*6).slice()};}
count(){return this.x.mv_count();}
seed(n){this.x.mv_seed(n);}
get time(){return this.x.mv_time();}
get totalTime(){return this.x.mv_total_time();}
seek(ms){return this.x.mv_seek(ms);}
setTempo(factor){return this.x.mv_set_tempo(factor);}
setVolume(pct){return this.x.mv_set_volume(pct);}}
globalThis.Xmp=Xmp;