import { bestDecision } from './model-decision.js';
import { ExampleClient } from './example-client.js';
import { node, svgElement, drawDecorativeWave } from './demo-charts.js';
import { EEGViewer, timeLabel } from './eeg-viewer.js';
import { scalp } from './feature-filters.js';

const $ = selector => document.querySelector(selector);
for (const event of ['dragover','drop']) document.addEventListener(event,e=>{if([...e.dataTransfer?.types||[]].includes('Files'))e.preventDefault();});
const state = { bundle:null, finding:'abnormal', compare:false, run:0, controller:null, viewer:null };
const exampleClient=new ExampleClient();
function announce(text) {$('#app-status').textContent=text;}
function showError(message) {$('#upload-error').textContent=message;$('#upload-error').hidden=false;announce(message);}
function hideError() {$('#upload-error').textContent='';$('#upload-error').hidden=true;}

['hero-wave','sample-wave'].forEach((id,i)=>drawDecorativeWave(document.getElementById(id),i?'#f2c14e':'#2dd4bf',i?1:3));
const about=$('#about-dialog');
$('#about-open').addEventListener('click',()=>about.showModal());
$('#about-close').addEventListener('click',()=>about.close());
$('#about-done').addEventListener('click',()=>about.close());
const examplesDialog=$('#examples-dialog');
$('#examples-about-open').addEventListener('click',event=>{event.preventDefault();examplesDialog.showModal();});
$('#examples-close').addEventListener('click',()=>examplesDialog.close());
$('#examples-done').addEventListener('click',()=>examplesDialog.close());
examplesDialog.addEventListener('click',event=>{if(event.target===examplesDialog)examplesDialog.close();});
about.addEventListener('click',e=>{if(e.target===about){const r=about.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)about.close();}});

function showLoading(tile){
  $('#upload-idle').hidden=false;$('#upload-progress').hidden=false;$('#upload-complete').hidden=true;
  document.querySelectorAll('.is-loading').forEach(el=>el.classList.remove('is-loading'));
  $(tile).classList.add('is-loading');$('#upload-bar').value=0;$('#progress-number').textContent='0%';$('#progress-phase').textContent='Loading…';
}
function updateLoading({value}){if(Number.isFinite(value)){$('#upload-bar').value=value;$('#progress-number').textContent=`${Math.round(value)}%`;}}
function finishLoading(){document.querySelectorAll('.is-loading').forEach(el=>el.classList.remove('is-loading'));$('#upload-progress').hidden=true;$('#upload-complete').hidden=false;}
$('#load-sample').addEventListener('click',()=>startApprovedExample());
document.querySelectorAll('[data-example]').forEach(button=>button.addEventListener('click',()=>{if(state.controller)return;$('#example-select').value=button.dataset.example;document.querySelectorAll('[data-example]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));}));
$('#cancel-upload').addEventListener('click',()=>resetWorkspace('Preview cancelled.'));
$('#new-recording').addEventListener('click',()=>{resetWorkspace('Ready for a new preview.');$('#load-sample').focus();$('#dropzone').scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});

function resetWorkspace(message='') {
  state.run++;
  state.controller?.abort();state.controller=null;
  state.viewer?.destroy();state.viewer=null;
  state.bundle=null;
  document.querySelectorAll('.is-loading').forEach(el=>el.classList.remove('is-loading'));
  $('#upload-idle').hidden=false;$('#upload-progress').hidden=true;$('#upload-complete').hidden=true;
  $('#results').hidden=true;$('#empty-preview').hidden=false;
  $('#findings .panel-footnote').hidden=false;
  $('#decision-form').hidden=true;$('.record-summary').classList.remove('example-summary');$('#meta-reference').parentElement.hidden=false;$('#feature-grid').classList.remove('real-feature-grid');$('.development-context').hidden=false;$('#features .section-note').hidden=false;
  ['#features','#signal'].forEach(id=>$(id).hidden=false);
  $('.feature-controls').hidden=false;$('.feature-count-line').hidden=false;$('#filter-toolbar').hidden=false;
  $('#real-feature-search').hidden=true;$('#feature-query').value='';
  $('#download-features').hidden=false;$('#download-report').lastChild.textContent='Demo report';
  $('#results-heading').childNodes[0].textContent='Your demo workspace';$('#results-heading .synthetic-pill').textContent='';
  $('#results-heading .synthetic-pill').hidden=true;
  $('#selected-name').textContent='';$('#selected-detail').textContent='';$('#completion-message').textContent='';
  hideError();
  if(message)announce(message);
}
async function startApprovedExample() {
  if(state.controller)return;
  resetWorkspace();
  const run=state.run, caseId=$('#example-select').value;
  state.controller=new AbortController();const controller=state.controller;
  showLoading('.sample-card');
  $('#selected-name').textContent=caseId;
  $('#selected-detail').textContent='Authorised held-out example / no upload';
  $('#progress-detail').textContent='Loading saved example data. No recording is being uploaded.';$('#upload-bar').setAttribute('aria-label','Example loading progress');
  announce(`Loading ${caseId}. No local file is read or transmitted.`);
  try {
    const bundle=await exampleClient.startExample(caseId,{signal:controller.signal,onProgress:progress=>{if(run===state.run)updateLoading(progress);}});
    if(run!==state.run||controller.signal.aborted)return;
    state.bundle=bundle;state.finding='abnormal';state.compare=false;
    $('#empty-preview').hidden=true;$('#results').hidden=false;
    $('#completion-message').textContent='';
    initialiseApprovedWorkspace();await state.viewer.render();
    if(run!==state.run)return;
    finishLoading();
    announce(`${caseId} ready. Saved scores and available Integrated Gradients are shown.`);
    $('#results-heading').focus({preventScroll:true});
  } catch(error) {
    if(error.name==='AbortError'||run!==state.run)return;
    resetWorkspace();showError(`The approved example could not be opened. ${error.message}`);
  } finally {if(run===state.run)state.controller=null;}
}

function initialiseApprovedWorkspace() {
  const {results,manifest,features,caseId}=state.bundle;
  const legend=$('#prediction-legend');legend.replaceChildren(...results.models.map(m=>{const label=node('span','table-model',m.short);label.style.setProperty('--col',m.color);label.title=m.name;return label;}));
  $('#results-heading').childNodes[0].textContent=`Test EEG ${caseId.slice(-2)}`;$('#results-heading .synthetic-pill').hidden=true;
  $('.workspace-heading p:not(.eyebrow)').textContent='Held-out set example with frozen outputs, features and a 30-second data segment to check out contributions to the prediction at a glance on real data.';
  $('#download-report').lastChild.textContent='Download report';$('#download-features').hidden=true;
  $('#findings .section-heading p:not(.eyebrow)').textContent='Model-assigned probability: probability of the positive class based on the input, according to each model. Bold * identifies the model family selected per outcome using validation data. These are not validated clinical risk estimates.';
  $('#findings .panel-footnote').hidden=true;
  $('#meta-duration').textContent='30 s';
  $('#meta-channels').replaceChildren(document.createTextNode(manifest.signal.channels.length+' '),node('small','','channels'));
  $('#meta-fs').replaceChildren(document.createTextNode(manifest.signal.sample_rate_hz+' '),node('small','','Hz'));
  $('#meta-reference').parentElement.hidden=true;$('.record-summary').classList.add('example-summary');renderDecisionForm(results);$('#decision-form').hidden=false;
  $('#features .section-heading p:not(.eyebrow)').textContent='Compare features from this recording with those of the training set. Each shape shows the range of values; the gold line marks this example. The thick line marks the median; the thinner lines mark the 5%, 25%, 75%, and 95% quantiles.';
  $('#features .section-note').hidden=true;$('.development-context').hidden=true;$('#feature-grid').classList.add('real-feature-grid');
  $('#development-label').textContent='Training set';
  $('#development-detail').textContent='Aggregated training-set distributions; no individual reference rows or labels are loaded.';
  $('.sample-key').textContent='Authorised example';
  $('.feature-controls').hidden=true;$('.feature-count-line').hidden=true;
  $('#real-feature-search').hidden=false;$('#feature-query').value='';
  initialiseRealFeatureFilters(features);renderFeatureVector(features);
  $('#filter-toolbar').hidden=!state.bundle.displayPresets;
  $('#signal .section-heading p:not(.eyebrow)').textContent='Predictions and features refer to the complete recording. The signal explorer shows a selected 30-second excerpt. DDC and SGC attributions describe the three consecutive 10-second model inputs within that excerpt.';
  $('#attribution-enabled').closest('label').querySelector('b').textContent='';
  $('.event-buttons').hidden=true;
  $('.overview-label span:first-child').textContent='DISPLAYED SEGMENT';$('.overview-label span:last-child').textContent='00:30 / example';
  $('label[for="trace-position"]').textContent='Position within the displayed segment, in seconds';
  $('.timeline-ticks').replaceChildren(...['00:00','00:10','00:20','00:30'].map(t=>node('span','',t)));
  $('#trace-source').textContent=caseId;
  $('#trace-window').value='10';$('#trace-scale').value='100';$('#trace-polarity').value='up';
  ['#filter-hp','#filter-lp','#filter-notch'].forEach(id=>{$(id).checked=true;});
  $('#trace-error').hidden=true;
  state.viewer=new EEGViewer(exampleClient,state.bundle);
  renderPredictions();
}

function renderDecisionForm(results){
  const root=$('#decision-items');root.replaceChildren();
  const background=new Set(['frequency','topography','reactivity','asymmetry']);
  for(const [heading,belongs] of [['Background',true],['Abnormal findings',false]]){
    const column=node('div','decision-group');column.append(node('h4','',heading));
    for(const finding of results.findings.filter(f=>background.has(f.id)===belongs)){
      const decision=bestDecision(finding),model=results.models.find(m=>m.id===finding.best_model);
      const item=node('div','decision-item');item.append(node('strong','',finding.name));
      const choices=node('div','decision-choices');
      for(const label of [finding.negative_class,finding.positive_class]){
        const checked=decision?.label===label,choice=node('span','decision-choice');
        const box=node('span','decision-checkbox',checked?'☑':'☐');box.setAttribute('role','checkbox');box.setAttribute('aria-checked',String(checked));box.setAttribute('aria-readonly','true');box.setAttribute('aria-label',`${label}: ${checked?'selected':'not selected'}`);
        choice.append(box,document.createTextNode(` ${label}`));
        if(checked)choice.append(node('span','decision-probability',` ${Math.round(decision.predictedClassProbability*100)}% (${model?.short||'Model'})`));
        choices.append(choice);
      }
      item.append(choices);if(!decision)item.append(node('span','decision-probability','Prediction unavailable'));
      column.append(item);
    }
    root.append(column);
  }
}
function featureTitle(part){
  const bits=part.split('.');if(bits[0]==='microstates'){
    if(bits[1]==='T'&&bits.length===4)return `Transition ${bits[2]} → ${bits[3]}`;
    if(bits.length===3)return `${bits[2]} ${bits[1].replaceAll('_',' ')}`;
  }
  return bits.slice(1).join('; ').replaceAll('_',' ').replace(/^\w/,c=>c.toUpperCase());
}
function featureUnit(part){
  if(part.startsWith('microstates.duration_s.'))return 's';
  if(/^spectral\.(peak_freq_|peak_bandwidth|spectral_centroid)/.test(part))return 'Hz';
  return '';
}
function renderFeatureVector(features) {
  const grid=$('#feature-grid');grid.replaceChildren();
  $('#feature-count').textContent=`${features.names.length} frozen feature values`;
  features.names.forEach((name,i)=>{
    const dist=features.distributions[i];if(!dist.available||!Array.isArray(dist.domain)||dist.domain.length!==2||!dist.domain.every(Number.isFinite)||dist.domain[0]>=dist.domain[1]||!Array.isArray(dist.density)||dist.density.length<2||!dist.density.every(v=>Number.isFinite(v)&&v>=0)||!dist.density.some(v=>v>0))return;
    const value=features.values[i];if(!Number.isFinite(value))return;const card=node('article','feature-card');card.dataset.feature=name;
    const parts=name.split('__'), rawFeature=parts[3]||name;
    const title=featureTitle(rawFeature),unit=featureUnit(rawFeature);
    const summary=parts[4]==='value_mean_over_epochs'?'Mean over epochs':parts[4]==='value_std_over_epochs'?'Standard deviation over epochs':(parts[4]||'').replaceAll('_',' ');
    card.append(node('h3','',title),node('span','feature-region',[parts[2],parts[0],summary].filter(Boolean).join(' / ')),node('div','feature-value',`${Number(value).toPrecision(6)}${unit?` ${unit}`:''}`));
    card.title=name;
    const percentile=features.percentiles[i];
    const [lo,hi]=dist.domain,x=v=>12+(v-lo)/(hi-lo)*316,mid=38,d=dist.density;
    const upper=d.map((v,j)=>`${(12+j/(d.length-1)*316).toFixed(2)},${(mid-v*23).toFixed(2)}`),lower=d.map((v,j)=>`${(12+j/(d.length-1)*316).toFixed(2)},${(mid+v*23).toFixed(2)}`).reverse();
    const svg=svgElement('svg',{class:'feature-chart',viewBox:'0 0 340 92',role:'img','aria-label':`${name}, training n ${dist.n}, example value ${value}${value<lo||value>hi?', outside displayed range':''}`});
    svg.append(svgElement('path',{d:`M${upper.join('L')}L${lower.join('L')}Z`,fill:'rgba(45,212,191,.12)',stroke:'rgba(45,212,191,.55)'}));
    for(const [i,q] of (dist.quantiles||[]).entries()){const qx=x(q);svg.append(svgElement('line',{x1:qx,x2:qx,y1:24,y2:52,stroke:'#d6e4ef','stroke-width':i===2?3:1}));}
    const px=x(Math.max(lo,Math.min(hi,value)));svg.append(svgElement('line',{x1:px,x2:px,y1:10,y2:65,stroke:'#f2c14e','stroke-width':2}));
    svg.append(svgElement('text',{x:12,y:84,fill:'#788ba5','font-size':9},Number(lo).toPrecision(3)),svgElement('text',{x:328,y:84,'text-anchor':'end',fill:'#788ba5','font-size':9},Number(hi).toPrecision(3)));
    card.append(svg,node('div','microcopy',`${percentile===null?'Percentile unavailable':`${percentile.toFixed(1)}th percentile`}${value<lo||value>hi?'; outside displayed range':''}`));grid.append(card);
  });
  filterRealFeatures();
}

const realGroups=[['#real-roi',2],['#real-domain',0],['#real-summary',4]];
const roiChannels={central:['C3','C4'],frontal:['Fp1','Fp2','F3','F4','F7','F8'],hemicontrast:['Fp1','Fp2','F3','F4','F7','F8','C3','C4','T3','T4','P3','P4','T5','T6','O1','O2'],midline:['Fz','Cz','Pz'],occipital:['O1','O2'],parietal:['P3','P4','T5','T6'],temporal:['T3','T4'],global:['Fp1','Fp2','F3','F4','F7','F8','C3','C4','T3','T4','P3','P4','T5','T6','O1','O2','Fz','Cz','Pz']};
function syncRealRois(){const select=$('#real-roi'),selected=new Set([...select.selectedOptions].map(x=>x.value)),all=$('#real-roi-all');all.checked=selected.size===select.options.length;all.indeterminate=selected.size>0&&!all.checked;for(const b of $('#real-roi-buttons').children){const active=selected.has(b.dataset.roi);b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));}}
$('#real-roi-all').addEventListener('change',e=>{for(const o of $('#real-roi').options)o.selected=e.target.checked;syncRealRois();if(state.bundle?.kind==='approved-example')filterRealFeatures();});
function initialiseRealFeatureFilters(features){for(const [selector,index] of realGroups){const select=$(selector);const values=[...new Set(features.names.map(name=>name.split('__')[index]).filter(Boolean))];select.replaceChildren(...values.map(value=>{const option=node('option','',value.replaceAll('_',' '));option.value=value;option.selected=true;return option;}));}const root=$('#real-roi-buttons');root.replaceChildren();for(const option of $('#real-roi').options){const b=node('button','roi-button');b.type='button';b.dataset.roi=option.value;b.append(scalp(roiChannels[option.value]||[],option.value==='hemicontrast'),node('span','',option.textContent));b.addEventListener('click',()=>{option.selected=!option.selected;syncRealRois();filterRealFeatures();});root.append(b);}syncRealRois();}
function filterRealFeatures(){const words=$('#feature-query').value.trim().toLowerCase().split(/\s+/).filter(Boolean);const selections=realGroups.map(([selector,index])=>({index,values:new Set([...$(selector).selectedOptions].map(option=>option.value))}));for(const card of $('#feature-grid').children){const id=card.dataset.feature,parts=id.split('__');const match=words.every(word=>id.toLowerCase().includes(word))&&selections.every(group=>group.values.has(parts[group.index]));card.hidden=!match;}}
$('#feature-query').addEventListener('input',()=>{if(state.bundle?.kind==='approved-example')filterRealFeatures();});
realGroups.forEach(([selector])=>$(selector).addEventListener('change',()=>{if(state.bundle?.kind==='approved-example')filterRealFeatures();}));
$('#real-filter-reset').addEventListener('click',()=>{$('#feature-query').value='';realGroups.forEach(([selector])=>[...$(selector).options].forEach(option=>{option.selected=true;}));syncRealRois();if(state.bundle?.kind==='approved-example')filterRealFeatures();});

function renderPredictions() {
  const {results}=state.bundle;
  const container=$('#probability-rows');container.replaceChildren();
  for(const finding of results.findings){
    const row=node('div','all-model-row');
    const label=node('span','finding-label');label.append(node('span','finding-name',finding.name));if(state.bundle.kind==='approved-example'){const d=bestDecision(finding),m=results.models.find(x=>x.id===finding.best_model),pred=node('span','finding-class',d?`Predicted: ${d.label} (${Math.round(d.predictedClassProbability*100)}%)`:'Predicted: unavailable');if(m)pred.style.color=m.color;label.append(pred);}else label.append(node('span','finding-class',finding.positive_class));if(state.bundle.kind==='approved-example')label.append(node('small','observed-value',`Observed: ${finding.observed_value}`));row.append(label);
    const bars=node('span','model-bars');
    if(state.bundle.kind==='approved-example'){const labels=node('span','threshold-sides');labels.append(node('span','',`${finding.negative_class} < 50%`),node('span','',`${finding.positive_class} ≥ 50%`));bars.append(labels);}
    for(const m of results.models){
      const score=finding.scores[m.id],bar=node('span','model-bar');bar.style.setProperty('--bar-color',m.color);const rail=node('span','model-bar-rail');const fill=node('span','model-bar-fill');if(Number.isFinite(score)){fill.style.width=`${score*100}%`;bar.setAttribute('aria-label',`${m.name}: model score ${Math.round(score*100)} percent`);if((state.bundle.kind==='approved-example')&&finding.best_model===m.id){bar.classList.add('is-best');bar.title='Validation-selected best model for this outcome.';}}else {bar.classList.add('is-unavailable');bar.title=finding.reasons?.[m.id]||finding.reason||'Not available for this session.';bar.setAttribute('aria-label',`${m.name}: not available. ${bar.title}`);}rail.append(fill);if(state.bundle.kind==='approved-example')rail.append(node('span','threshold-tick'));bar.append(rail);bar.append(node('span','model-bar-value',Number.isFinite(score)?`${finding.best_model===m.id?'* ':''}${Math.round(score*100)}%`:'—'));bars.append(bar);
    }
    row.append(bars);container.append(row);
  }
  const table=$('#comparison-table');
  table.replaceChildren();
  const caption=node('caption','sr-only',state.bundle.kind==='approved-example'?'Saved positive-class model outputs for the authorised example.':'Saved positive-class probabilities for all four models');table.append(caption);
  const head=node('thead'),headRow=node('tr');headRow.append(node('th','','Report finding'));if(state.bundle.kind==='approved-example')headRow.append(node('th','decision-column','Model’s decision on the finding'));
  results.models.forEach(m=>{const cell=node('th');cell.scope='col';const label=node('span','table-model',m.short);label.style.setProperty('--col',m.color);cell.append(label);headRow.append(cell);});head.append(headRow);table.append(head);
  const body=node('tbody');
  results.findings.forEach(f=>{const row=node('tr'),cell=node('th','',f.name);cell.scope='row';if(state.bundle.kind!=='approved-example')cell.append(node('span','finding-class',f.positive_class));if(state.bundle.kind==='approved-example')cell.append(node('small','observed-value',`Observed: ${f.observed_value}`));row.append(cell);if(state.bundle.kind==='approved-example')row.append(node('td','decision-column',`< 50%: ${f.negative_class}; ≥ 50%: ${f.positive_class}`));results.models.forEach(m=>{const score=f.scores[m.id],td=node('td','',Number.isFinite(score)?`${Math.round(score*100)}%`:'Not available');if(Number.isFinite(score))td.style.color=m.color;if((state.bundle.kind==='approved-example')&&f.best_model===m.id){td.classList.add('is-best');td.textContent=`* ${td.textContent}`;}if(!Number.isFinite(score))td.title=f.reasons?.[m.id]||f.reason||'Not available for this session.';row.append(td);});body.append(row);});table.append(body);
  $('#probability-rows').hidden=state.compare;$('#comparison-container').hidden=!state.compare;
  const toggle=$('#prediction-view');toggle.setAttribute('aria-pressed',String(state.compare));toggle.setAttribute('aria-label',state.compare?'Table view active; switch to bars':'Table view');toggle.querySelector('use').setAttribute('href',state.compare?'#i-bars':'#i-table');toggle.querySelector('span').textContent=state.compare?'Bars':'Table';
}
$('#prediction-view').addEventListener('click',()=>{if(!state.bundle)return;state.compare=!state.compare;renderPredictions();});

function download(filename,content,type) {
  const url=URL.createObjectURL(new Blob([content],{type}));const anchor=node('a');anchor.href=url;anchor.download=filename;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('#download-report').addEventListener('click',()=>{
  if(!state.bundle)return;
  if(state.bundle.kind==='approved-example'){const deep=state.bundle.deepAttributions;const report={schema_version:'1.0.0',kind:'EEGist authorised static example',case_id:state.bundle.caseId,license:{name:'EEGist Research and Education License 1.0',terms:'https://peppedrone.github.io/EEGist/terms/'},attribution_project:'EEGist',synthetic:false,inference_rerun:false,source_identifier_included:false,recording:{displayed_segment_seconds:30,channels:state.bundle.manifest.signal.channels,sample_rate_hz:state.bundle.manifest.signal.sample_rate_hz},score_scope:'complete source recording',findings:state.bundle.results.findings,features:Object.fromEntries(state.bundle.features.names.map((name,i)=>[name,state.bundle.features.values[i]])),attribution:deep?{method:deep.method,models:deep.models,outcomes:deep.outcomes,input_windows_seconds:deep.input_windows_seconds,segments_seconds:deep.segments_seconds,window_policy:deep.window_policy}:null};download(`${state.bundle.caseId}-report.json`,JSON.stringify(report,null,2),'application/json');announce('Example report exported without source identifiers or EEG samples.');return;}
});
$('#download-features').addEventListener('click',()=>{
  if(!state.bundle)return;
  if(state.bundle.kind==='approved-example'){const lines=[['feature_id','value'].join(',')];state.bundle.features.names.forEach((name,i)=>lines.push([name,state.bundle.features.values[i]].map(v=>`"${String(v).replaceAll('"','""')}"`).join(',')));download(`${state.bundle.caseId}-features.csv`,lines.join('\r\n'),'text/csv;charset=utf-8');announce('Frozen feature vector exported.');return;}

});

window.addEventListener('pagehide',()=>{state.controller?.abort();state.viewer?.destroy();});

window.addEventListener('pageshow',event=>{if(event.persisted)resetWorkspace('Preview reset after returning to the page.');});
