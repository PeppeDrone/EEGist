import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ExampleClient } from '../docs/assets/js/example-client.js';
import { sha256 } from '../docs/assets/js/sha256.js';

if (process.env.NO_WEB_CRYPTO) Object.defineProperty(globalThis, 'crypto', {value: undefined, configurable:true});
for (const value of ['', 'abc', 'a'.repeat(1000)]) {
  const bytes = new TextEncoder().encode(value);
  assert.equal(await sha256(bytes.buffer), createHash('sha256').update(bytes).digest('hex'));
}

globalThis.window = { fetch: async url => {
  try {
    const bytes = await readFile(url);
    return { ok:true, arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength), json:async()=>JSON.parse(bytes.toString()) };
  } catch { return { ok:false, status:404 }; }
} };
const client=new ExampleClient(), signal=new AbortController().signal;
const selected={frequency:'roi',topography:'roi',reactivity:'roi',asymmetry:'roi',epileptiform:'roi',focal_slowing:'ddc',bilateral_slowing:'sgc',abnormal:'roi'};
const positive={frequency:'Slowed',topography:'Partial',reactivity:'Partial',asymmetry:'Yes',epileptiform:'Yes',focal_slowing:'Yes',bilateral_slowing:'Yes',abnormal:'Abnormal'};
for(const id of ['testeeg01','testeeg02','testeeg03','testeeg04','testeeg05']) {
  const metadata=JSON.parse(await readFile(new URL(`../docs/resources/examples/${id}/metadata.json`,import.meta.url),'utf8'));
  const forbidden=new Set(['id_export','patient_id','patient_name','recording_date','birth_date','age','diagnosis','diagnostic_suspect','source_filename']);
  const checkKeys=value=>{if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){assert.ok(!forbidden.has(key.toLowerCase()),`Unexpected metadata field: ${key}`);checkKeys(child);}};
  checkKeys(metadata);
  const bundle=await client.startExample(id,{signal,onProgress:()=>{}});
  assert.equal(bundle.caseId,id);
  assert.ok(bundle.deepAttributions,'Verified attribution must be available');
  assert.equal(bundle.results.findings.length,8);
  for(const finding of bundle.results.findings) {
    assert.equal(finding.best_model,selected[finding.id]);
    assert.equal(finding.positive_class,positive[finding.id]);
    assert.ok(['roi','eegnet','ddc','sgc'].every(model=>Number.isFinite(finding.scores[model])&&finding.scores[model]>=0&&finding.scores[model]<=1));
  }
  assert.equal(bundle.features.values.length,646);
  assert.equal(bundle.features.percentiles.length,646);
  assert.ok(bundle.features.percentiles.every(value=>value===null||(Number.isFinite(value)&&value>=0&&value<=100)));
  const trace=await client.getTrace({start:20,duration:10,preset:'000',signal});
  assert.equal(trace.rows.length,19);
  assert.equal(trace.rows[0].length,1280);
  assert.equal(trace.start,20);
  const presetHashes=new Set();
  for(const preset of ['000','001','010','011','100','101','110','111']){
    const a=await client.getTrace({start:5,duration:10,preset,signal});
    const b=await client.getTrace({start:10,duration:10,preset,signal});
    assert.deepEqual([...a.rows[0].slice(5*128)],[...b.rows[0].slice(0,5*128)]);
    const asset=metadata.display_presets.variants[preset];
    const raw=await readFile(new URL(`../docs/resources/examples/${id}/${asset.path}`,import.meta.url));
    assert.equal(createHash('sha256').update(raw).digest('hex'),asset.sha256);
    presetHashes.add(asset.sha256);
  }
  assert.equal(presetHashes.size,8);
  assert.ok(client.presetCache.size<=2);
  if(bundle.deepAttributions) {
    const raw=await readFile(new URL(`../docs/resources/examples/${id}/${bundle.deepAttributions.path}`,import.meta.url));
    assert.equal(createHash('sha256').update(raw).digest('hex'),bundle.deepAttributions.sha256);
    const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
    for(const [mi,model] of ['ddc','sgc'].entries()) for(const [oi,finding] of bundle.results.findings.entries()) {
      const rows=bundle.deepAttributions.pairs[model][finding.id];
      assert.equal(rows.length,19);
      for(let second=0;second<30;second++) for(let channel=0;channel<19;channel++) assert.equal(rows[channel][second],view.getFloat32((((mi*8+oi)*30+second)*19+channel)*4,true));
    }
  }
}
console.log('PASS five example assets, bounded trace and available IG dimensions');

// Corrupt or absent attribution data must not break the recording or reuse a prior map.
const originalFetch=globalThis.window.fetch;
for (const failure of ['missing','hash','truncated','outcome-order','channel-order','signal-link','missing-provenance','nonfinite']) {
  globalThis.window.fetch=async url=>{
    const response=await originalFetch(url),path=String(url);
    if(path.endsWith('/testeeg01/metadata.json')&&['hash','outcome-order','channel-order','signal-link','missing-provenance','nonfinite'].includes(failure)){
      const value=await response.json();
      if(failure==='hash')value.deep_attributions.sha256='0'.repeat(64);
      if(failure==='outcome-order')value.deep_attributions.outcomes.reverse();
      if(failure==='channel-order')value.signal.channels.reverse();
      if(failure==='signal-link')value.deep_attributions.input_signal_sha256='0'.repeat(64);
      if(failure==='missing-provenance')delete value.deep_attributions.input_signal_sha256;
      if(failure==='nonfinite'){
        const raw=await readFile(new URL('../docs/resources/examples/testeeg01/deep-ig.f32',import.meta.url));
        raw.writeFloatLE(NaN,0);value.deep_attributions.sha256=createHash('sha256').update(raw).digest('hex');
      }
      return {ok:true,json:async()=>value};
    }
    if(path.endsWith('/testeeg01/deep-ig.f32')){
      if(failure==='missing')return {ok:false,status:404};
      if(failure==='truncated'||failure==='nonfinite'){
        const raw=Buffer.from(await response.arrayBuffer());
        if(failure==='nonfinite')raw.writeFloatLE(NaN,0);
        const data=failure==='truncated'?raw.subarray(0,100):raw;
        return {ok:true,arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)};
      }
    }
    return response;
  };
  const bundle=await new ExampleClient().startExample('testeeg01',{signal,onProgress:()=>{}});
  assert.equal(bundle.deepAttributions,null,`${failure}: attribution must be unavailable`);
  assert.equal(bundle.trace.rows.length,19,`${failure}: signal remains usable`);
}
globalThis.window.fetch=originalFetch;
console.log('PASS missing, corrupt and inconsistent IG is unavailable without fallback');
