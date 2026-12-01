import { DEMO_CONFIG as config } from './demo-config.js';
import { sha256 } from './sha256.js';

const MODELS = [
  { id:'roi', name:'ROI-feature model', short:'ROI features', color:'#6FA8DC' },
  { id:'eegnet', name:'EEGNet', short:'EEGNet', color:'#E58A6E' },
  { id:'ddc', name:'DualDomainConformer', short:'DDC', color:'#3FC2AB' },
  { id:'sgc', name:'SpatialGraphConformer', short:'SGC', color:'#A98BE0' },
];
const NEGATIVE = {frequency:'Normal',topography:'Yes',reactivity:'Yes',asymmetry:'No',epileptiform:'No',focal_slowing:'No',bilateral_slowing:'No',abnormal:'Normal'};
const IG_CHANNELS='Fp1 Fp2 F7 F3 Fz F4 F8 T7 C3 Cz C4 T8 P7 P3 Pz P4 P8 O1 O2'.split(' ');
const asFloat32 = buffer => {
  if (buffer.byteLength % 4) throw new Error('Invalid binary example payload.');
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) return new Float32Array(buffer);
  const view=new DataView(buffer), out=new Float32Array(buffer.byteLength/4);
  for(let i=0;i<out.length;i++)out[i]=view.getFloat32(i*4,true);
  return out;
};

/** Static adapter for the five expressly authorised held-out examples. */
export class ExampleClient {
  constructor() { this.manifest=null; this.bundle=null; this.presetCache=new Map(); }
  async fetch(path, binary=false, signal) {
    const response=await window.fetch(new URL(path, config.examplesBase), { signal, credentials:'omit', cache:'no-cache' });
    if(!response.ok) throw new Error(`Could not load approved example asset ${path} (HTTP ${response.status}).`);
    return binary ? response.arrayBuffer() : response.json();
  }
  async list(signal) {
    if(!this.manifest) this.manifest=await this.fetch('manifest.json',false,signal);
    if(this.manifest.kind!=='authorised-static-held-out-examples'||!Array.isArray(this.manifest.cases)) throw new Error('Unsupported approved-example manifest.');
    return this.manifest;
  }
  async startExample(caseId,{onProgress,signal}) {
    const manifest=await this.list(signal);
    const entry=manifest.cases.find(item=>item.id===caseId);
    if(!entry) throw new Error('Unknown approved example.');
    onProgress({value:10,stage:0,text:'Preparing approved example'});
    const metadata=await this.fetch(entry.metadata,false,signal);
    const [signalBuffer,featureBuffer]=await Promise.all([
      this.fetch(`${caseId}/${metadata.signal.path}`,true,signal),
      this.fetch(`${caseId}/${metadata.features.path}`,true,signal),
    ]);
    const kdeResponse=await window.fetch(new URL('../../resources/features/training-kde.json',import.meta.url),{signal,credentials:'omit',cache:'no-cache'});
    if(!kdeResponse.ok)throw new Error('Training feature distributions are unavailable.');
    const kde=await kdeResponse.json();
    onProgress({value:65,stage:2,text:'Loading 30-second EEG and frozen outputs'});
    const waveform=asFloat32(await signalBuffer), features=asFloat32(await featureBuffer);
    const [channels,samples]=metadata.signal.shape;
    if(metadata.case_id!==caseId||channels!==metadata.signal.channels.length||samples!==metadata.signal.sample_rate_hz*metadata.signal.duration_seconds||waveform.length!==channels*samples||features.length!==metadata.features.names.length) throw new Error('Approved-example dimensions do not match the manifest.');
    if(kde.reference!=='training set'||kde.features.length!==features.length||kde.features.some((f,i)=>f.id!==metadata.features.names[i])||!Array.isArray(metadata.features.percentiles)||metadata.features.percentiles.length!==features.length||metadata.features.percentiles.some(p=>p!==null&&(!Number.isFinite(p)||p<0||p>100)))throw new Error('Training feature catalog does not match the example.');
    const rows=metadata.signal.channels.map((_,channel)=>waveform.slice(channel*samples,(channel+1)*samples));
    let deepAttributions=null;
    if(metadata.deep_attributions){
      try {
        const spec=metadata.deep_attributions;
        if(JSON.stringify(spec.models)!==JSON.stringify(['ddc','sgc'])||JSON.stringify(spec.outcomes)!==JSON.stringify(metadata.findings.map(f=>f.id))||JSON.stringify(metadata.signal.channels)!==JSON.stringify(IG_CHANNELS)||JSON.stringify(spec.shape)!==JSON.stringify([2,8,30,channels]))throw new Error('Invalid attribution catalog.');
        if(spec.input_signal_sha256){
          const signalHash=await sha256(signalBuffer);
          if(signalHash!==spec.input_signal_sha256||signalHash!==metadata.signal.sha256||JSON.stringify(spec.channels)!==JSON.stringify(IG_CHANNELS)||JSON.stringify(spec.relative_input_intervals_seconds)!==JSON.stringify([[0,10],[10,20],[20,30]]))throw new Error('Attribution does not match the displayed signal.');
        } else throw new Error('Attribution provenance has not been verified.');
        const raw=await this.fetch(`${caseId}/${spec.path}`,true,signal);
        const hash=await sha256(raw);
        const data=asFloat32(raw);
        if(hash!==spec.sha256||data.length!==2*8*30*channels||data.some(v=>!Number.isFinite(v)))throw new Error('Invalid attribution asset.');
        const pairs={};spec.models.forEach((model,mi)=>{pairs[model]={};spec.outcomes.forEach((outcome,oi)=>{pairs[model][outcome]=metadata.signal.channels.map((_,channel)=>Float32Array.from({length:30},(_,second)=>data[((mi*8+oi)*30+second)*channels+channel]));});});
        deepAttributions={...spec,pairs};
      } catch(error) { if(signal?.aborted)throw error; }
    }
    this.presetCache.clear();
    this.bundle={
      kind:'approved-example',
      manifest:{signal:{duration_seconds:metadata.signal.duration_seconds,sample_rate_hz:metadata.signal.sample_rate_hz,channels:metadata.signal.channels,events:[]}},
      results:{models:MODELS,findings:metadata.findings.map(f=>({...f,negative_class:NEGATIVE[f.id],threshold:0.5})),provenance:{selection:manifest.best_model_marker,thresholds:'Frozen test manifests: hemi_lpny ROI and fullrec deep models, threshold 0.5.'}},
      features:{names:metadata.features.names,values:features,distributions:kde.features,percentiles:metadata.features.percentiles},
      defaultAttributionOutcome:entry.ig_outcome,
      deepAttributions,
      trace:{rows,fs:metadata.signal.sample_rate_hz,channels:metadata.signal.channels},
      displayPresets:metadata.display_presets||null,
      caseId,
    };
    onProgress({value:100,stage:3,text:'Approved example ready'});
    return this.bundle;
  }
  async getTrace({start,duration,preset,signal}) {
    if(signal?.aborted) throw new DOMException('The preview was cancelled.','AbortError');
    if(!this.bundle) throw new Error('Load an approved example before requesting a trace.');
    const {fs,channels}=this.bundle.trace, duration_seconds=this.bundle.manifest.signal.duration_seconds;
    let rows=this.bundle.trace.rows;
    if(this.bundle.displayPresets&&preset!=='000'){
      if(!/^[01]{3}$/.test(preset))throw new Error('Invalid display filter preset.');
      if(!this.presetCache.has(preset)){
        const asset=this.bundle.displayPresets.variants[preset];if(!asset)throw new Error('Display preset is unavailable.');
        const data=asFloat32(await this.fetch(`${this.bundle.caseId}/${asset.path}`,true,signal));
        if(data.length!==channels.length*duration_seconds*fs||data.some(v=>!Number.isFinite(v)))throw new Error('Invalid display preset data.');
        const size=duration_seconds*fs;this.presetCache.set(preset,channels.map((_,i)=>data.slice(i*size,(i+1)*size)));
        while(this.presetCache.size>2)this.presetCache.delete(this.presetCache.keys().next().value);
      }
      rows=this.presetCache.get(preset);
    }
    const safeStart=Math.max(0,Math.min(start,duration_seconds-duration));
    const first=Math.floor(safeStart*fs), end=Math.min(Math.ceil((safeStart+duration)*fs),duration_seconds*fs);
    return {start:first/fs,duration:(end-first)/fs,fs,channels,rows:rows.map(row=>row.slice(first,end)),preset:this.bundle.displayPresets?preset:'raw'};
  }
  clearTraceCache() {}
}
