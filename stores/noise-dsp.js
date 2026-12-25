export const NOISE_LOOP_SECONDS=[10,13];export const NOISE_GATE_KNEE_DB=12;export const NOISE_DETECTOR_MS=20;export const NOISE_CURVE_SIZE=8193;export function createNoiseSquarerCurve(){const curve=new Float32Array(NOISE_CURVE_SIZE);for (let i=0;i<NOISE_CURVE_SIZE;i++){const x=(2*i)/(NOISE_CURVE_SIZE-1)-1;curve[i]=x*x;}
return curve;}
export function createNoiseGateCurve(){const curve=new Float32Array(NOISE_CURVE_SIZE);const kneeLow=Math.pow(10,-NOISE_GATE_KNEE_DB/10);for (let i=0;i<NOISE_CURVE_SIZE;i++){const u=(2*i)/(NOISE_CURVE_SIZE-1)-1;if (u<=kneeLow){curve[i]=1;}else if (u>=1){curve[i]=0;}else{const t=Math.log10(u/kneeLow)/(NOISE_GATE_KNEE_DB/10);curve[i]=1-t*t*(3-2*t);}}
return curve;}
export function onePoleCoefficients(ms,sampleRate){const tau=Math.max(0.005,ms/1000);const a=1-Math.exp(-1/(sampleRate*tau));return{feedforward:[a],feedback:[1,-(1-a)]};}
export function noiseThresholdScale(thresholdDb){return 1/Math.pow(10,thresholdDb/10);}
export function noiseLevelToLinear(powerDb){return Math.pow(10,powerDb/20);}
export function noiseLoopMixGain(){return 1/Math.sqrt(NOISE_LOOP_SECONDS.length);}