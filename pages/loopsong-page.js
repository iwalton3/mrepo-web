import {defineComponent,html,when,Component} from 'vdx/framework.js';import {auth,songs as songsApi,getStreamUrl} from '../offline/offline-api.js';import {moduleFailed} from '../modules/engine.js';import {getAudioUrl} from '../offline/offline-audio.js';import {player} from '../stores/player-store.js';import {notify} from '../stores/notify.js';function formatDuration(seconds){if (!seconds&&seconds!==0) return'0:00';const h=Math.floor(seconds/3600);const m=Math.floor((seconds%3600)/60);const s=Math.floor(seconds%60);if (h>0){return`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;}
return`${m}:${String(s).padStart(2,'0')}`;}
class BeatAnalyzer{constructor(analyser,{numBands=12}={}){this.analyser=analyser;this.numBands=numBands;this.freqData=new Uint8Array(analyser.frequencyBinCount);this.timeData=new Uint8Array(analyser.fftSize);const binCount=analyser.frequencyBinCount;this.bandRanges=[];for (let i=0;i<numBands;i++){const start=Math.floor(Math.pow(binCount,i/numBands));const end=Math.floor(Math.pow(binCount,(i+1)/numBands));this.bandRanges.push([Math.max(1,start),Math.max(start+1,end)]);}
this.prevEnergy=0;this.energyHistory=[];this.historySize=10;this.lastOnsetTime=0;this.minOnsetInterval=0.1;this.envelopeHistory=[];}
getEnvelope(){this.analyser.getByteFrequencyData(this.freqData);const envelope=[];for (const[start,end]of this.bandRanges){let sum=0;for (let i=start;i<end&&i<this.freqData.length;i++){sum+=this.freqData[i];}
envelope.push(sum/(end-start));}
const max=Math.max(...envelope,1);return envelope.map(e=>e/max);}
getChroma(){this.analyser.getByteFrequencyData(this.freqData);const chroma=new Array(12).fill(0);const sampleRate=this.analyser.context.sampleRate;const binCount=this.analyser.frequencyBinCount;const binWidth=sampleRate/(binCount*2);for (let i=1;i<binCount;i++){const freq=i*binWidth;if (freq<60||freq>4000) continue;const midi=12*Math.log2(freq/440)+69;const pitchClass=Math.round(midi)%12;chroma[pitchClass]+=this.freqData[i];}
const max=Math.max(...chroma,1);return chroma.map(c=>c/max);}
getLowEnergy(){this.analyser.getByteFrequencyData(this.freqData);const lowBins=Math.floor(this.freqData.length/8);let sum=0;for (let i=1;i<lowBins;i++){sum+=this.freqData[i];}
return sum/lowBins;}
isOnset(currentTime=0){const energy=this.getLowEnergy();this.energyHistory.push(energy);if (this.energyHistory.length>this.historySize){this.energyHistory.shift();}
if (this.energyHistory.length<5){this.prevEnergy=energy;return false;}
if (currentTime-this.lastOnsetTime<this.minOnsetInterval){this.prevEnergy=energy;return false;}
const avgEnergy=this.energyHistory.reduce((a,b)=>a+b,0)/this.energyHistory.length;const isRising=energy>this.prevEnergy*1.05;const isAboveAvg=energy>avgEnergy*1.08;const isOnset=isRising&&isAboveAvg;this.prevEnergy=energy;if (isOnset){this.lastOnsetTime=currentTime;}
return isOnset;}
getSamples(){this.analyser.getByteTimeDomainData(this.timeData);const samples=new Float32Array(this.timeData.length);for (let i=0;i<this.timeData.length;i++){samples[i]=(this.timeData[i]-128)/128;}
return samples;}
getAmplitude(){this.analyser.getByteTimeDomainData(this.timeData);let sum=0;for (let i=0;i<this.timeData.length;i++){const sample=(this.timeData[i]-128)/128;sum+=sample*sample;}
return Math.sqrt(sum/this.timeData.length);}
captureSnapshot(time){const envelope=this.getEnvelope();const chroma=this.getChroma();const amplitude=this.getAmplitude();this.envelopeHistory.push({time,envelope,chroma,amplitude});}
getWindowFingerprint(centerTime,windowDuration){const halfWindow=windowDuration/2;const startTime=centerTime-halfWindow;const endTime=centerTime+halfWindow;const snapshots=this.envelopeHistory.filter(s=>s.time>=startTime&&s.time<=endTime);if (snapshots.length<10) return null;snapshots.sort((a,b)=>a.time-b.time);const fingerprint=[];for (let i=1;i<snapshots.length;i++){const prev=snapshots[i-1];const curr=snapshots[i];let bits=0;for (let p=0;p<12;p++){if (curr.chroma[p]>prev.chroma[p]){bits|=(1<<p);}}
for (let p=0;p<12;p++){if (curr.chroma[p]>curr.chroma[(p+1)%12]){bits|=(1<<(12+p));}}
fingerprint.push(bits);}
const amplitudeShape=snapshots.map(s=>s.amplitude);return{fingerprint,amplitudeShape,snapshotCount:snapshots.length,startTime:snapshots[0].time,endTime:snapshots[snapshots.length-1].time};}
static compareFingerprintsChromaprint(fp1,fp2){if (!fp1||!fp2||fp1.fingerprint.length<5||fp2.fingerprint.length<5){return{score:0,offset:0};}
const f1=fp1.fingerprint;const f2=fp2.fingerprint;const minLen=Math.min(f1.length,f2.length);const maxLag=Math.floor(minLen*0.2);const center=f1.length/2;const zone1=25;const zone2=100;let bestScore=-Infinity;let bestLag=0;for (let lag=-maxLag;lag<=maxLag;lag++){let zone1Dist=0,zone1Count=0;let zone2Dist=0,zone2Count=0;let zone3Dist=0,zone3Count=0;for (let i=0;i<f1.length;i++){const j=i+lag;if (j>=0&&j<f2.length){const xor=f1[i]^f2[j];const diffBits=BeatAnalyzer._popcount(xor);const cubedDist=diffBits*diffBits*diffBits;const distFromCenter=Math.abs(i-center);if (distFromCenter<=zone1){zone1Dist+=cubedDist;zone1Count++;}else if (distFromCenter<=zone2){zone2Dist+=cubedDist;zone2Count++;}else{zone3Dist+=cubedDist;zone3Count++;}}}
let totalDist=0;if (zone1Count>0) totalDist+=(zone1Dist/zone1Count)*0.2;if (zone2Count>0) totalDist+=(zone2Dist/zone2Count)*0.4;if (zone3Count>0) totalDist+=(zone3Dist/zone3Count)*0.4;const maxDist=13824;const score=1-(totalDist/maxDist);if (score>bestScore){bestScore=score;bestLag=lag;}}
return{score:Math.max(0,bestScore),offset:bestLag};}
static _popcountTable=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4,1,2,2,3,2,3,3,4,2,3,3,4,3,4,4,5,1,2,2,3,2,3,3,4,2,3,3,4,3,4,4,5,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,1,2,2,3,2,3,3,4,2,3,3,4,3,4,4,5,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,3,4,4,5,4,5,5,6,4,5,5,6,5,6,6,7,1,2,2,3,2,3,3,4,2,3,3,4,3,4,4,5,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,3,4,4,5,4,5,5,6,4,5,5,6,5,6,6,7,2,3,3,4,3,4,4,5,3,4,4,5,4,5,5,6,3,4,4,5,4,5,5,6,4,5,5,6,5,6,6,7,3,4,4,5,4,5,5,6,4,5,5,6,5,6,6,7,4,5,5,6,5,6,6,7,5,6,6,7,6,7,7,8];static _popcount(n){const bl=BeatAnalyzer._popcountTable;return bl[n&0xff]+bl[(n>>8)&0xff]+bl[(n>>16)&0xff]+bl[(n>>24)&0xff];}
static compareEnvelopes(env1,env2){if (env1.length!==env2.length) return 0;let dot=0,norm1=0,norm2=0;for (let i=0;i<env1.length;i++){dot+=env1[i]*env2[i];norm1+=env1[i]*env1[i];norm2+=env2[i]*env2[i];}
if (norm1===0||norm2===0) return 0;return dot/(Math.sqrt(norm1)*Math.sqrt(norm2));}
static crossCorrelate(samples1,samples2,maxLag=256){const downsampleFactor=16;const coarseMaxLag=Math.ceil(maxLag/downsampleFactor);const coarse1=[];const coarse2=[];for (let i=0;i<samples1.length;i+=downsampleFactor){coarse1.push(samples1[i]);}
for (let i=0;i<samples2.length;i+=downsampleFactor){coarse2.push(samples2[i]);}
const coarseResult=BeatAnalyzer._correlateArrays(coarse1,coarse2,coarseMaxLag);const coarseLag=coarseResult.bestLag*downsampleFactor;const fineSearchRange=downsampleFactor*2;const fineResult=BeatAnalyzer._correlateArrays(samples1,samples2,fineSearchRange,coarseLag-fineSearchRange);return{correlation:Math.max(0,fineResult.bestCorr),offset:fineResult.bestLag};}
static _correlateArrays(arr1,arr2,maxLag,startLag=null){const n1=arr1.length;const n2=arr2.length;let norm1=0,norm2=0;for (let i=0;i<n1;i++) norm1+=arr1[i]*arr1[i];for (let i=0;i<n2;i++) norm2+=arr2[i]*arr2[i];const normFactor=Math.sqrt(norm1*norm2);if (normFactor===0) return{bestCorr:0,bestLag:0};let bestCorr=-Infinity;let bestLag=0;const lagStart=startLag!==null?startLag:-maxLag;const lagEnd=startLag!==null?startLag+maxLag*2:maxLag;for (let lag=lagStart;lag<=lagEnd;lag++){let sum=0;let count=0;for (let i=0;i<n1;i++){const j=i+lag;if (j>=0&&j<n2){sum+=arr1[i]*arr2[j];count++;}}
if (count>n1/4){const corr=sum/normFactor;if (corr>bestCorr){bestCorr=corr;bestLag=lag;}}}
return{bestCorr,bestLag};}}
class CrossfadeLooper{constructor(audioBuffer,audioContext,{crossfadeDuration=0.5,captureWindow=60,scanWindow=90,sampleInterval=0.02,structuralWindow=5,matchThreshold=0.75,minSongLength=60}={}){this.audioBuffer=audioBuffer;this.audioContext=audioContext;this.crossfadeDuration=crossfadeDuration;this.captureWindow=captureWindow;this.scanWindow=scanWindow;this.sampleInterval=sampleInterval;this.structuralWindow=structuralWindow;this.matchThreshold=matchThreshold;this.minSongLength=minSongLength;this.duration=audioBuffer.duration;this.isPlaying=false;this.currentSource=null;this._contextTimeAtStart=0;this._bufferOffsetAtStart=0;this._scheduledLoopTime=null;this._loopCount=0;this.gain1=audioContext.createGain();this.gain2=audioContext.createGain();this.gain1.gain.value=1;this.gain2.gain.value=0;this.masterGain=audioContext.createGain();this.masterGain.gain.value=1;this.activeGain=this.gain1;this.nextGain=this.gain2;this.gain1.connect(this.masterGain);this.gain2.connect(this.masterGain);this.analyser1=audioContext.createAnalyser();this.analyser1.fftSize=32768;this.analyser1.smoothingTimeConstant=0.3;this.analyser2=audioContext.createAnalyser();this.analyser2.fftSize=32768;this.analyser2.smoothingTimeConstant=0.3;this.beatAnalyzer1=new BeatAnalyzer(this.analyser1);this.beatAnalyzer2=new BeatAnalyzer(this.analyser2);this.startBeats=[];this.endBeats=[];this.analysisComplete=false;this.bestLoopPoint=null;this.onLoop=null;}
connect(destination){this.destination=destination;this.masterGain.connect(destination);}
setVolume(value){this.masterGain.gain.value=value;}
getCurrentTime(){if (!this.isPlaying) return this._lastPosition||0;const elapsed=this.audioContext.currentTime-this._contextTimeAtStart;return this._bufferOffsetAtStart+elapsed;}
play(startOffset=0){if (this.currentSource){try{this.currentSource.stop();}catch (e){}
this.currentSource.disconnect();}
this.currentSource=this.audioContext.createBufferSource();this.currentSource.buffer=this.audioBuffer;this.currentSource.connect(this.activeGain);this._contextTimeAtStart=this.audioContext.currentTime;this._bufferOffsetAtStart=startOffset;this._scheduledLoopTime=null;this.activeGain.gain.setValueAtTime(1,this.audioContext.currentTime);this.nextGain.gain.setValueAtTime(0,this.audioContext.currentTime);this.currentSource.start(0,startOffset);this.isPlaying=true;this._startMonitoring();}
pause(){this._lastPosition=this.getCurrentTime();if (this.currentSource){try{this.currentSource.stop();}catch (e){}
this.currentSource.disconnect();this.currentSource=null;}
this.isPlaying=false;this._stopMonitoring();}
stop(){this.pause();this._lastPosition=0;this._loopCount=0;}
_startMonitoring(){if (this._monitorInterval) return;this._monitorInterval=setInterval(()=>this._monitorLoop(),100);}
_stopMonitoring(){if (this._monitorInterval){clearInterval(this._monitorInterval);this._monitorInterval=null;}}
_findBestLoopPoint(){const startHistory=this.beatAnalyzer1.envelopeHistory;const endHistory=this.beatAnalyzer2.envelopeHistory;if (startHistory.length<50||endHistory.length<50){console.log('Loop: Not enough snapshots (need 50+)',{start:startHistory.length,end:endHistory.length});return null;}
const stepSize=0.5;const halfWindow=this.structuralWindow/2;const structuralCandidates=[];const startTimes=[];const endTimes=[];for (let t=halfWindow;t<=this.captureWindow-halfWindow;t+=stepSize){startTimes.push(t);}
for (let t=endHistory[0].time+halfWindow;t<=endHistory[endHistory.length-1].time-halfWindow;t+=stepSize){endTimes.push(t);}
console.log('Loop: Comparing windows -',startTimes.length,'start x',endTimes.length,'end =',startTimes.length*endTimes.length,'pairs');if (startTimes.length>0){const sampleFp=this.beatAnalyzer1.getWindowFingerprint(startTimes[0],this.structuralWindow);if (sampleFp){console.log('Loop: Sample fingerprint from start section:',{length:sampleFp.fingerprint.length,first5:sampleFp.fingerprint.slice(0,5).map(n=>n.toString(2).padStart(24,'0')),snapshotCount:sampleFp.snapshotCount});}}
let comparisons=0;let skippedFp=0;let allScores=[];for (const endTime of endTimes){const endFp=this.beatAnalyzer2.getWindowFingerprint(endTime,this.structuralWindow);if (!endFp||endFp.fingerprint.length<20){skippedFp++;continue;}
for (const startTime of startTimes){const startFp=this.beatAnalyzer1.getWindowFingerprint(startTime,this.structuralWindow);if (!startFp||startFp.fingerprint.length<20){skippedFp++;continue;}
comparisons++;const{score,offset}=BeatAnalyzer.compareFingerprintsChromaprint(endFp,startFp);allScores.push(score);if (score>=this.matchThreshold){structuralCandidates.push({endTime,startTime,structuralScore:score,alignmentOffset:offset,endFp,startFp});}}}
if (allScores.length>0){allScores.sort((a,b)=>b-a);console.log('Loop: Fingerprint scores - best:',(allScores[0]*100).toFixed(1)+'%','median:',(allScores[Math.floor(allScores.length/2)]*100).toFixed(1)+'%','threshold:',(this.matchThreshold*100).toFixed(1)+'%');console.log('Loop: Top 5 scores:',allScores.slice(0,5).map(s=>(s*100).toFixed(1)+'%').join(', '));}
console.log('Loop: Comparisons:',comparisons,'skipped (short fp):',skippedFp,'candidates above threshold:',structuralCandidates.length);if (structuralCandidates.length===0){console.log('Loop: No structural matches found above threshold');return null;}
const bestStructuralScore=Math.max(...structuralCandidates.map(c=>c.structuralScore));let topCandidates=structuralCandidates.filter(c=>c.structuralScore>=bestStructuralScore-0.05);topCandidates.sort((a,b)=>b.structuralScore-a.structuralScore);topCandidates=topCandidates.slice(0,10);console.log('Loop: Top candidates for fine alignment:',topCandidates.length);const fineWindow=0.5;const refined=[];for (const candidate of topCandidates){const coarseAlignedStart=candidate.startTime+(candidate.alignmentOffset*this.sampleInterval);let bestFineScore=0;let bestEndTime=candidate.endTime;let bestStartTime=coarseAlignedStart;for (let offsetMs=-500;offsetMs<=500;offsetMs+=20){const offsetS=offsetMs/1000;const testEndTime=candidate.endTime+offsetS;const testStartTime=coarseAlignedStart+offsetS;const endFp=this.beatAnalyzer2.getWindowFingerprint(testEndTime,fineWindow);const startFp=this.beatAnalyzer1.getWindowFingerprint(testStartTime,fineWindow);if (!endFp||!startFp||endFp.fingerprint.length<5||startFp.fingerprint.length<5){continue;}
const{score}=BeatAnalyzer.compareFingerprintsChromaprint(endFp,startFp);if (score>bestFineScore){bestFineScore=score;bestEndTime=testEndTime;bestStartTime=testStartTime;}}
refined.push({endTime:bestEndTime,startTime:bestStartTime,fineScore:bestFineScore,structuralScore:candidate.structuralScore,combinedScore:candidate.structuralScore*0.3+bestFineScore*0.7});console.log(`Loop:   Candidate end=${candidate.endTime.toFixed(1)}s: fineScore=${(bestFineScore*100).toFixed(1)}% offset=${((bestEndTime-candidate.endTime)*1000).toFixed(0)}ms`);}
for (const r of refined){r.loopDuration=r.endTime-r.startTime;}
const clusterThreshold=5;refined.sort((a,b)=>b.loopDuration-a.loopDuration);const clusters=[];for (const r of refined){let addedToCluster=false;for (const cluster of clusters){if (Math.abs(cluster.duration-r.loopDuration)<=clusterThreshold){cluster.candidates.push(r);if (r.fineScore>cluster.bestFineScore){cluster.bestFineScore=r.fineScore;cluster.bestCandidate=r;}
addedToCluster=true;break;}}
if (!addedToCluster){clusters.push({duration:r.loopDuration,bestFineScore:r.fineScore,bestCandidate:r,candidates:[r]});}}
clusters.sort((a,b)=>{const durationDiff=b.duration-a.duration;const fineDiff=b.bestFineScore-a.bestFineScore;const durationAsScore=durationDiff*0.00005;return (fineDiff+durationAsScore)>0?1:-1;});console.log('Loop: Duration clusters:');clusters.slice(0,3).forEach((c,i)=>{console.log(`Loop:   Cluster ${i+1}: ~${c.duration.toFixed(0)}s duration, ${c.candidates.length} candidates, best fine=${(c.bestFineScore*100).toFixed(1)}%`);});const bestCluster=clusters[0];const winner=bestCluster.bestCandidate;console.log('Loop: Winner from best cluster:');console.log(`Loop:   end=${winner.endTime.toFixed(2)}s -> start=${winner.startTime.toFixed(2)}s (fine=${(winner.fineScore*100).toFixed(1)}% duration=${winner.loopDuration.toFixed(1)}s)`);const endBeat=this.endBeats.reduce((closest,b)=>Math.abs(b.time-winner.endTime)<Math.abs(closest.time-winner.endTime)?b:closest,this.endBeats[0]);const startBeat=this.startBeats.reduce((closest,b)=>Math.abs(b.time-winner.startTime)<Math.abs(closest.time-winner.startTime)?b:closest,this.startBeats[0]);let finalStartTime=winner.startTime;if (endBeat?.samples&&startBeat?.samples){const sampleRate=this.audioContext.sampleRate;const samples1=endBeat.samples;const samples2=startBeat.samples;const len=Math.min(samples1.length,samples2.length);const maxLag=Math.min(Math.floor(sampleRate*0.05),Math.floor(len/4));let minError=Infinity;let bestOffset=0;for (let lag=-maxLag;lag<=maxLag;lag++){let error=0;let count=0;for (let i=0;i<len;i++){const j=i+lag;if (j>=0&&j<len){const diff=samples1[i]-samples2[j];error+=diff*diff;count++;}}
if (count>0){error/=count;if (error<minError){minError=error;bestOffset=lag;}}}
const timeOffset=bestOffset/sampleRate;finalStartTime=startBeat.time+timeOffset;console.log(`Loop: Sample refinement: offset=${bestOffset} samples (${(timeOffset*1000).toFixed(1)}ms), error=${minError.toFixed(6)}`);}
return{endTime:winner.endTime,startTime:finalStartTime,score:winner.fineScore};}
_monitorLoop(){if (!this.isPlaying) return;const currentTime=this.getCurrentTime();if (this.analysisComplete&&this.bestLoopPoint){const timeToLoop=this.bestLoopPoint.endTime-currentTime;if (timeToLoop>0.5&&timeToLoop<=2.0&&!this._scheduledLoopTime){this._scheduleLoop();}}
if (!this.bestLoopPoint&&!this._scheduledLoopTime){const timeToEnd=this.duration-currentTime;if (timeToEnd>0.5&&timeToEnd<=2.0){this._scheduleLoopToStart();}}}
_scheduleLoop(){if (!this.bestLoopPoint||this._scheduledLoopTime) return;const currentPos=this.getCurrentTime();const timeUntilLoop=this.bestLoopPoint.endTime-currentPos;const crossfadeStart=this.audioContext.currentTime+timeUntilLoop;this._scheduledLoopTime=crossfadeStart;console.log(`Loop: Scheduling crossfade in ${(timeUntilLoop*1000).toFixed(0)}ms`,`(end=${this.bestLoopPoint.endTime.toFixed(2)}s -> start=${this.bestLoopPoint.startTime.toFixed(2)}s)`);const nextSource=this.audioContext.createBufferSource();nextSource.buffer=this.audioBuffer;nextSource.connect(this.nextGain);this.activeGain.gain.setValueAtTime(1,crossfadeStart);this.activeGain.gain.linearRampToValueAtTime(0,crossfadeStart+this.crossfadeDuration);this.nextGain.gain.setValueAtTime(0,crossfadeStart);this.nextGain.gain.linearRampToValueAtTime(1,crossfadeStart+this.crossfadeDuration);nextSource.start(crossfadeStart,this.bestLoopPoint.startTime);if (this.currentSource){try{this.currentSource.stop(crossfadeStart+this.crossfadeDuration+0.1);}catch (e){}}
this._nextSource=nextSource;const swapDelay=(timeUntilLoop+this.crossfadeDuration)*1000+50;setTimeout(()=>this._completeCrossfade(),swapDelay);}
_scheduleLoopToStart(){if (this._scheduledLoopTime) return;const currentPos=this.getCurrentTime();const timeUntilEnd=this.duration-currentPos;const crossfadeStart=this.audioContext.currentTime+timeUntilEnd-this.crossfadeDuration;this._scheduledLoopTime=crossfadeStart;console.log(`Loop: Scheduling loop to start in ${(timeUntilEnd*1000).toFixed(0)}ms`);const nextSource=this.audioContext.createBufferSource();nextSource.buffer=this.audioBuffer;nextSource.connect(this.nextGain);this.activeGain.gain.setValueAtTime(1,crossfadeStart);this.activeGain.gain.linearRampToValueAtTime(0,crossfadeStart+this.crossfadeDuration);this.nextGain.gain.setValueAtTime(0,crossfadeStart);this.nextGain.gain.linearRampToValueAtTime(1,crossfadeStart+this.crossfadeDuration);nextSource.start(crossfadeStart,0);if (this.currentSource){try{this.currentSource.stop(crossfadeStart+this.crossfadeDuration+0.1);}catch (e){}}
this._nextSource=nextSource;const swapDelay=timeUntilEnd*1000+50;setTimeout(()=>this._completeCrossfade(),swapDelay);}
_completeCrossfade(){this.currentSource=this._nextSource;this._nextSource=null;[this.activeGain,this.nextGain]=[this.nextGain,this.activeGain];const loopStartTime=this.bestLoopPoint?this.bestLoopPoint.startTime:0;this._contextTimeAtStart=this._scheduledLoopTime;this._bufferOffsetAtStart=loopStartTime;this._scheduledLoopTime=null;this._loopCount++;console.log(`Loop: Crossfade complete, loop #${this._loopCount}`);if (this.onLoop) this.onLoop();}
async runAnalysis(audio1,source1,audio2,source2,silentGain){console.log('Loop: Starting analysis...');source1.connect(this.analyser1);source2.connect(this.analyser2);this.beatAnalyzer1.envelopeHistory=[];this.beatAnalyzer2.envelopeHistory=[];this.startBeats=[];this.endBeats=[];console.log('Loop: Analyzing start section...');audio1.currentTime=0;await audio1.play();await new Promise(resolve=>{let lastSampleTime=0;const captureStart=()=>{if (audio1.currentTime>=this.captureWindow){audio1.pause();resolve();return;}
const currentTime=audio1.currentTime;if (currentTime-lastSampleTime>=this.sampleInterval){this.beatAnalyzer1.captureSnapshot(currentTime);if (this.beatAnalyzer1.isOnset(currentTime)){const envelope=this.beatAnalyzer1.getEnvelope();const chroma=this.beatAnalyzer1.getChroma();const samples=this.beatAnalyzer1.getSamples();this.startBeats.push({time:currentTime,envelope,chroma,samples});}
lastSampleTime=currentTime;}
requestAnimationFrame(captureStart);};captureStart();});console.log('Loop: Start section -',this.beatAnalyzer1.envelopeHistory.length,'snapshots,',this.startBeats.length,'beats');if (this.duration>=this.minSongLength){console.log('Loop: Analyzing end section...');const endStart=Math.max(0,this.duration-this.scanWindow);audio2.currentTime=endStart;this.beatAnalyzer2.energyHistory=[];this.beatAnalyzer2.prevEnergy=0;await audio2.play();await new Promise(resolve=>{let lastSampleTime=endStart;const captureEnd=()=>{if (audio2.ended||audio2.currentTime>=this.duration-0.1){audio2.pause();resolve();return;}
const currentTime=audio2.currentTime;if (currentTime-lastSampleTime>=this.sampleInterval){this.beatAnalyzer2.captureSnapshot(currentTime);if (this.beatAnalyzer2.isOnset(currentTime)){const envelope=this.beatAnalyzer2.getEnvelope();const chroma=this.beatAnalyzer2.getChroma();const samples=this.beatAnalyzer2.getSamples();this.endBeats.push({time:currentTime,envelope,chroma,samples});}
lastSampleTime=currentTime;}
requestAnimationFrame(captureEnd);};captureEnd();});console.log('Loop: End section -',this.beatAnalyzer2.envelopeHistory.length,'snapshots,',this.endBeats.length,'beats');}
this.bestLoopPoint=this._findBestLoopPoint();this.analysisComplete=true;if (this.bestLoopPoint){console.log('Loop: Found loop point',{endTime:this.bestLoopPoint.endTime.toFixed(2),startTime:this.bestLoopPoint.startTime.toFixed(2),score:(this.bestLoopPoint.score*100).toFixed(1)+'%'});}else{console.log('Loop: No suitable loop point found, will loop to start');}
return this.bestLoopPoint;}}
export class LoopsongPage extends Component{static props={params:{},query:{}}
constructor(props){super(props);this.state={song:null,error:null,loading:true,bufferLoading:false,analyzing:false,isPlaying:false,currentTime:0,duration:0,volume:parseFloat(localStorage.getItem('loopsong-volume')||'1.0'),loopCount:0,copied:false};}
async mounted(){const uuid=this.props.params?.uuid;if (!uuid){this.state.error='No song UUID provided';this.state.loading=false;return;}
await this._loadSong(uuid);}
propsChanged(prop){if (prop!=='params'&&prop!=='query') return;const uuid=this.props.params?.uuid;const same=uuid===this._currentUuid;if (!uuid||(same&&(this.state.song||this.props.query?.s===this._askedSig))) return;this._teardownSong();this.state.song=null;this.state.error=null;this.state.isPlaying=false;this.state.currentTime=0;this.state.duration=0;this.state.loopCount=0;this.state.analyzing=false;this.state.bufferLoading=false;this._loadSong(uuid);}
unmounted(){this._loadRequestId=(this._loadRequestId||0)+1;if (this._looper){this._looper.stop();}
if (this._analysisAudio1){this._analysisAudio1.pause();this._analysisAudio1.src='';}
if (this._analysisAudio2){this._analysisAudio2.pause();this._analysisAudio2.src='';}
if (this._timeUpdateInterval){clearInterval(this._timeUpdateInterval);}
if (this._audioContext){this._audioContext.close().catch(()=>{});}}
async _loadSong(uuid){this._currentUuid=uuid;const requestId=this._loadRequestId=(this._loadRequestId||0)+1;this.state.loading=true;this.state.error=null;try{const sig=this._askedSig=this.props.query?.s;let song=!sig||await auth.signedIn()?await songsApi.get(uuid).catch(e=>{if (!sig||!e.signedOut) throw e;}):null;if (!song&&sig) song=await songsApi.getByLink(uuid,sig);if (this._loadRequestId!==requestId) return;if (!song||song.error){this.state.error=song?.error||'Song not found';this.state.loading=false;return;}
this.state.song=song;this.state.duration=song.duration_seconds||0;this._permalink=songsApi.permalink(uuid);this._permalink.catch(e=>console.warn('No permalink:',e));let audioUrl=await getAudioUrl(uuid);if (this._loadRequestId!==requestId) return;if (!audioUrl){audioUrl=getStreamUrl(uuid,song.type);}
this._audioUrl=audioUrl;this.state.loading=false;}catch (e){if (this._loadRequestId!==requestId) return;console.error('Failed to load song:',e);this.state.error=`Failed to load song: ${e.message}`;this.state.loading=false;}}
_teardownSong(){if (this._looper){this._looper.stop();this._looper=null;}
if (this._analysisAudio1){this._analysisAudio1.pause();this._analysisAudio1.src='';this._analysisAudio1=null;}
if (this._analysisAudio2){this._analysisAudio2.pause();this._analysisAudio2.src='';this._analysisAudio2=null;}
if (this._timeUpdateInterval){clearInterval(this._timeUpdateInterval);this._timeUpdateInterval=null;}
this._audioBuffer=null;this._audioUrl=null;}
async _forThisSong(request,apply){const shown=this._loadRequestId;let answer;try{answer=await request();}catch (e){if (this._loadRequestId===shown) throw e;console.warn('Failed, for a song that is no longer on show:',e);}
if (this._loadRequestId!==shown) return false;apply(answer);return true;}
async _decodeSong(){const{uuid,type}=this.state.song;let url=this._audioUrl;let context=player.getAudioContext();if (!context){const tempAudio=new Audio();tempAudio.src=url;const{disconnect}=await player.connectExternalAudio(tempAudio);disconnect();tempAudio.src='';context=player.getAudioContext();}
if (!context){throw new Error('Failed to get audio context');}
if (context.state==='suspended'){await context.resume();}
const decode=async ()=>{const response=await fetch(url);if (!response.ok) throw new Error(`Could not load the song (${response.status})`);return context.decodeAudioData(await response.arrayBuffer());};const buffer=await decode().catch(e=>{if (!moduleFailed(uuid,url)) throw e;url=getStreamUrl(uuid,type);return decode();});return{context,url,buffer};}
_useSong({context,url,buffer}){this._audioContext=context;this._audioUrl=url;this._audioBuffer=buffer;this.state.duration=buffer.duration;const eqFilters=player.getEQFilters();const destination=(eqFilters&&eqFilters.length>0)?eqFilters[0]:context.destination;this._looper=new CrossfadeLooper(buffer,context);this._looper.connect(destination);this._looper.setVolume(this.state.volume);this._looper.onLoop=()=>{this.state.loopCount++;};}
async _runAnalysis(){const looper=this._looper,context=this._audioContext;const audio1=this._analysisAudio1=new Audio();const audio2=this._analysisAudio2=new Audio();this.state.analyzing=true;try{for (const audio of[audio1,audio2]){audio.src=this._audioUrl;audio.preload='auto';audio.volume=1;}
await Promise.all([audio1,audio2].map(audio=>new Promise((resolve,reject)=>{audio.addEventListener('canplaythrough',resolve,{once:true});audio.addEventListener('error',reject,{once:true});audio.load();})));const{source:source1,disconnect:disconnect1}=await player.connectExternalAudio(audio1);const{source:source2,disconnect:disconnect2}=await player.connectExternalAudio(audio2);disconnect1();disconnect2();const silentGain=context.createGain();silentGain.gain.value=0;silentGain.connect(context.destination);source1.connect(silentGain);source2.connect(silentGain);await looper.runAnalysis(audio1,source1,audio2,source2,silentGain);silentGain.disconnect();source1.disconnect();source2.disconnect();}finally{for (const audio of[audio1,audio2]){audio.pause();audio.src='';}
if (this._analysisAudio1===audio1){this._analysisAudio1=this._analysisAudio2=null;this.state.analyzing=false;}}}
async togglePlay(){if (!this._audioUrl||this.state.bufferLoading) return;if (this.state.isPlaying){if (this._looper){this._looper.pause();}
this.state.isPlaying=false;if (this._timeUpdateInterval){clearInterval(this._timeUpdateInterval);this._timeUpdateInterval=null;}}else{try{if (!this._audioBuffer){this.state.bufferLoading=true;const shown=await this._forThisSong(()=>this._decodeSong(),(song)=>this._useSong(song));if (!shown) return;this.state.bufferLoading=false;}
if (this._audioContext.state==='suspended'&&!await this._forThisSong(()=>this._audioContext.resume(),()=>{})) return;if (!this._looper.analysisComplete&&!this.state.analyzing){this._runAnalysis().catch(e=>console.error('Analysis error:',e));}
const startPosition=this._looper.getCurrentTime()||0;this._looper.play(startPosition);this.state.isPlaying=true;this._timeUpdateInterval=setInterval(()=>{if (this._looper&&this._looper.isPlaying){this.state.currentTime=this._looper.getCurrentTime();}},250);}catch (e){console.error('Play failed:',e);this.state.bufferLoading=false;this.state.error='Playback failed. Try clicking play again.';}}}
handleSeek(e){const rect=e.currentTarget.getBoundingClientRect();const x=e.clientX-rect.left;const percent=x/rect.width;const newTime=percent*this.state.duration;if (this._looper&&this._looper.isPlaying){this._looper.play(newTime);}
this.state.currentTime=newTime;}
handleVolumeChange(e){const volume=parseFloat(e.target.value);this.state.volume=volume;if (this._looper){this._looper.setVolume(volume);}
localStorage.setItem('loopsong-volume',String(volume));}
async copyPermalink(){try{const link=await this._permalink;if (!link) throw new Error('This visitor has no permalink');await navigator.clipboard.writeText(link);this.state.copied=true;setTimeout(()=>{this.state.copied=false;},1500);}catch (e){console.error('Failed to copy:',e);notify('Could not copy the link','error');}}
goToLibrary(){window.location.hash='/';}
template(){const{song,error,loading,analyzing,isPlaying,currentTime,duration,volume,loopCount,copied}=this.state;if (loading){return html`
<div class="loop-page">
<div class="loading-state">
<div class="loading-spinner"></div>
<div class="loading-text">Loading song...</div>
</div>
</div>
`;}
if (error){return html`
<div class="loop-page">
<div class="error-state">
<div class="error-icon">!</div>
<div class="error-message">${error}</div>
<button class="back-btn" on-click="goToLibrary">Go to Library</button>
</div>
</div>
`;}
const progressPercent=duration>0?(currentTime/duration)*100:0;return html`
<div class="loop-page">
<div class="loop-container player-bar plain">
<div class="loop-badge">${analyzing?'Analyzing...':'Loop Mode'}</div>
<div class="song-info">
<h1 class="song-title">${song?.title||'Unknown'}</h1>
<div class="song-artist">${song?.artist||'Unknown Artist'}</div>
${when(song?.album,html`
<div class="song-album">${song.album}</div>
`)}
</div>
<div class="player-controls">
<button class="play-btn ${this.state.bufferLoading?'loading':''}" on-click="togglePlay">
${this.state.bufferLoading?html`<i class="mi mi-spin"></i>`:isPlaying?html`<i class="mi mi-pause"></i>`:html`<i class="mi mi-play"></i>`}
</button>
</div>
<div class="progress-section">
<div class="progress-bar" on-click="handleSeek">
<div class="progress-fill" style="width: ${progressPercent}%"></div>
</div>
<div class="time-display">
<span>${formatDuration(currentTime)}</span>
<span>${formatDuration(duration)}</span>
</div>
</div>
<div class="volume-section">
<i class="mi mi-${volume===0?'mute':volume<0.5?'volume-low':'volume'} volume-icon"></i>
<input type="range" class="volume-slider" min="0" max="1" step="0.01" value="${volume}" on-input="handleVolumeChange">
</div>
<div class="loop-stats">
<span class="loop-count">Loops: ${loopCount}</span>
</div>
<div class="actions">
<button class="action-btn ${copied?'copied':''}" on-click="copyPermalink">
${copied?'Copied!':'Copy Link'}
</button>
<button class="action-btn secondary" on-click="goToLibrary">
Go to Library
</button>
</div>
</div>
</div>
`;}
static styles=`
        :host {
            display: block;
            height: 100%;
        }

        .loop-page {
            min-height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
        }

        .loading-state,
        .error-state {
            text-align: center;
            color: var(--text-secondary, #a0a0a0);
        }

        .loading-spinner {
            width: 48px;
            height: 48px;
            border: 4px solid var(--surface-300, #404040);
            border-top-color: var(--primary-500, #3b82f6);
            border-radius: 50%;
            margin: 0 auto 16px;
            animation: spin 0.8s linear infinite;
        }

        @keyframes spin {
            to { transform: rotate(360deg); }
        }

        .error-icon {
            width: 64px;
            height: 64px;
            border-radius: 50%;
            background: var(--error-500, #ef4444);
            color: white;
            font-size: 32px;
            font-weight: bold;
            display: flex;
            align-items: center;
            justify-content: center;
            margin: 0 auto 16px;
        }

        .error-message {
            margin-bottom: 24px;
            color: var(--text-primary, #e0e0e0);
        }

        .loop-container {
            max-width: 400px;
            width: 100%;
            text-align: center;
        }

        .loop-badge {
            display: inline-block;
            background: var(--surface-200);
            color: var(--text-secondary);
            font-size: 0.8125rem;
            font-weight: 500;
            padding: 4px 12px;
            border-radius: 12px;
            margin-bottom: 24px;
        }

        .song-info {
            margin-bottom: 32px;
        }

        .song-title {
            font-size: 1.5rem;
            font-weight: 600;
            color: var(--text-primary, #e0e0e0);
            margin: 0 0 8px;
            line-height: 1.3;
        }

        .song-artist {
            font-size: 1rem;
            color: var(--text-secondary, #a0a0a0);
            margin-bottom: 4px;
        }

        .song-album {
            font-size: 0.875rem;
            color: var(--text-tertiary, #707070);
        }

        .player-controls {
            margin-bottom: 24px;
        }

        .play-btn {
            width: 72px;
            height: 72px;
            border-radius: 50%;
            background: var(--pa1);
            border: none;
            color: var(--shell-bg);
            font-size: 1.75rem;
            cursor: pointer;
            margin: 0 auto;
            padding: 0;
            display: flex;
            align-items: center;
            justify-content: center;
        }

        .play-btn:hover {
            filter: brightness(1.1);
        }

        /* Loading state */
        .play-btn.loading {
            cursor: wait;
            animation: pulse 1s infinite;
        }

        @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.6; }
        }

        .progress-section {
            margin-bottom: 20px;
        }

        .progress-bar {
            height: 8px;
            background: var(--surface-300, #404040);
            border-radius: 4px;
            cursor: pointer;
            overflow: hidden;
        }

        .progress-fill {
            height: 100%;
            background: var(--pa1);
            border-radius: 4px;
            transition: width 0.1s linear;
        }

        .time-display {
            display: flex;
            justify-content: space-between;
            margin-top: 8px;
            font-size: 0.75rem;
            color: var(--text-secondary, #a0a0a0);
            font-variant-numeric: tabular-nums;
        }

        .volume-section {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-bottom: 20px;
        }

        .volume-icon {
            font-size: 1.25rem;
            width: 28px;
            text-align: center;
        }

        .volume-slider {
            flex: 1;
            height: 6px;
            -webkit-appearance: none;
            appearance: none;
            background: var(--surface-300, #404040);
            border-radius: 3px;
            cursor: pointer;
        }

        .volume-slider::-webkit-slider-thumb {
            -webkit-appearance: none;
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: var(--primary-500, #3b82f6);
            cursor: pointer;
        }

        .volume-slider::-moz-range-thumb {
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: var(--primary-500, #3b82f6);
            border: none;
            cursor: pointer;
        }

        .loop-stats {
            margin-bottom: 24px;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .loop-count {
            background: var(--surface-200);
            color: var(--text-primary);
            padding: 4px 12px;
            border-radius: 12px;
        }

        .actions {
            display: flex;
            gap: 12px;
            justify-content: center;
        }

        .action-btn {
            padding: 10px 20px;
            border-radius: 8px;
            font-size: 0.875rem;
            font-weight: 500;
            cursor: pointer;
            transition: all 0.15s;
            background: var(--primary-500, #3b82f6);
            border: none;
            color: white;
        }

        .action-btn:hover {
            background: var(--primary-600, #2563eb);
        }

        .action-btn.secondary {
            background: var(--surface-300, #404040);
            color: var(--text-primary, #e0e0e0);
        }

        .action-btn.secondary:hover {
            background: var(--surface-400, #505050);
        }

        .action-btn.copied {
            background: var(--success-500, #22c55e);
        }

        .back-btn {
            padding: 12px 24px;
            border-radius: 8px;
            background: var(--primary-500, #3b82f6);
            border: none;
            color: white;
            font-size: 1rem;
            cursor: pointer;
            transition: background 0.15s;
        }

        .back-btn:hover {
            background: var(--primary-600, #2563eb);
        }

        @media (max-width: 480px) {
            .song-info,
            .loop-badge {
                margin-bottom: 1rem;
            }

            .loop-container {
                padding: 24px 20px;
            }

            .song-title {
                font-size: 1.25rem;
            }

            .actions {
                flex-direction: column;
            }
        }

    `}
export default defineComponent('loopsong-page',LoopsongPage);