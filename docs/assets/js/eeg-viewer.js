const $ = selector => document.querySelector(selector);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function timeLabel(seconds, decimals = false) {
  const mins = Math.floor(seconds / 60);
  const sec = seconds - mins * 60;
  return `${String(mins).padStart(2,'0')}:${decimals ? sec.toFixed(1).padStart(4,'0') : String(Math.floor(sec)).padStart(2,'0')}`;
}
function fitCanvas(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context.setTransform(ratio,0,0,ratio,0,0);
  return { context, width, height };
}


export class EEGViewer {
  constructor(client, bundle) {
    this.client = client;
    this.bundle = bundle;
    this.spec = bundle.manifest.signal;
    this.canvas = $('#trace-canvas');
    this.overview = $('#trace-overview');
    this.abort = new AbortController();
    this.defaultDuration=this.spec.duration_seconds>=10?10:5;
    this.start = 0; this.duration = this.defaultDuration; this.scale = 100; this.montage = 'reference'; this.negativeUp=true;
    this.attributionEnabled=false;this.attributionModel='sgc';this.attributionFinding='abnormal';
    this.preset = '111'; this.trace = null; this.displayRows = []; this.rowLabels = [];
    this.revision = 0; this.playTimer = null; this.lastTick = 0; this.destroyed = false;
    for(const option of $('#trace-window').options)option.disabled=Number(option.value)>this.spec.duration_seconds;
    $('#trace-window').value=String(this.defaultDuration);
    this.initAttribution();
    this.bind();
    this.observer = new ResizeObserver(() => { this.draw(); this.drawOverview(); });
    this.observer.observe(this.canvas);
    this.observer.observe(this.overview);
  }
  on(selector, event, callback) { $(selector).addEventListener(event, callback, { signal: this.abort.signal }); }
  initAttribution(){
    const option=(id,label)=>{const o=document.createElement('option');o.value=id;o.textContent=label;return o;};
    const models=this.bundle.results.models.filter(m=>m.id==='ddc'||m.id==='sgc');
    $('#attribution-model').replaceChildren(...models.map(m=>option(m.id,m.name)));
    $('#attribution-finding').replaceChildren(...this.bundle.results.findings.map(f=>option(f.id,f.name)));
    this.attributionModel='ddc';this.attributionFinding=this.bundle.defaultAttributionOutcome;
    $('#attribution-enabled').checked=false;$('#attribution-model').value=this.attributionModel;$('#attribution-finding').value=this.attributionFinding;
    this.updateAttributionStatus();
  }
  get activeAttribution(){return this.attributionEnabled&&this.montage==='reference'&&!!this.bundle.deepAttributions?.pairs?.[this.attributionModel]?.[this.attributionFinding];}
  updateAttributionStatus(){
    const toggle=$('#attribution-enabled');
    const pairAvailable=!!this.bundle.deepAttributions?.pairs?.[this.attributionModel]?.[this.attributionFinding];
    toggle.disabled=this.montage!=='reference'||!pairAvailable;
    if(toggle.disabled){this.attributionEnabled=false;toggle.checked=false;}
    const key=$('#attribution-key');key.hidden=!this.activeAttribution;
    const status=$('#attribution-status');
    const model=this.bundle.results.models.find(m=>m.id===this.attributionModel),finding=this.bundle.results.findings.find(f=>f.id===this.attributionFinding);
    const message=!pairAvailable?`${model?.short||'Model'} / ${finding?.name||'outcome'}: time-resolved attribution is unavailable.`:'';
    if(status.textContent!==message)status.textContent=message;
    const negative=$('#ig-negative'),positive=$('#ig-positive');
    $('#ig-caption').textContent='Contribution to model window probability:';
    {const labels={frequency:['normal frequency','slowed frequency'],topography:['preserved topography','partially preserved topography'],reactivity:['preserved reactivity','partially preserved reactivity'],asymmetry:['no asymmetry','asymmetry'],epileptiform:['no epileptiform discharges','epileptiform discharges'],focal_slowing:['no focal slowing','focal slowing'],bilateral_slowing:['no bilateral slowing','bilateral slowing'],abnormal:['normal EEG','abnormal EEG']};const pair=labels[this.attributionFinding]||[finding?.negative_class||'negative class',finding?.positive_class||'positive class'];negative.textContent=`Toward ${pair[0]}`;positive.textContent=`Toward ${pair[1]}`;key.classList.remove('mock-key');key.setAttribute('aria-label','Contribution to the positive-class model probability');}
    this.canvas.dataset.attribution=this.activeAttribution&&this.trace?`${this.attributionModel}:${this.attributionFinding}`:'off';
  }
  bind() {
    this.on('#attribution-enabled','change',e=>{this.attributionEnabled=e.target.checked;this.updateAttributionStatus();this.draw();});
    this.on('#attribution-model','change',e=>{this.attributionModel=e.target.value;this.updateAttributionStatus();this.draw();});
    this.on('#attribution-finding','change',e=>{this.attributionFinding=e.target.value;this.updateAttributionStatus();this.draw();});
    this.on('#trace-prev','click',()=>this.move(-this.duration));
    this.on('#trace-next','click',()=>this.move(this.duration));
    this.on('#trace-play','click',()=>this.playTimer ? this.pause() : this.play());
    this.on('#trace-window','change',e=>{this.duration=Number(e.target.value);this.start=clamp(this.start,0,this.spec.duration_seconds-this.duration);this.render();});
    this.on('#trace-scale','change',e=>{this.scale=Number(e.target.value);this.draw();});
    this.on('#trace-polarity','change',e=>{this.negativeUp=e.target.value==='up';this.draw();});
    ['#filter-hp','#filter-lp','#filter-notch'].forEach(id=>this.on(id,'change',()=>{this.preset=['#filter-hp','#filter-lp','#filter-notch'].map(s=>$(s).checked?'1':'0').join('');this.render();}));
    this.on('#trace-position','input',e=>{this.pause();this.start=Number(e.target.value);this.render();});
    this.on('#trace-overview','click',e=>{const rect=this.overview.getBoundingClientRect();this.pause();this.start=clamp((e.clientX-rect.left)/rect.width*this.spec.duration_seconds-this.duration/2,0,this.spec.duration_seconds-this.duration);this.render();});
    this.on('#trace-reset','click',()=>this.reset());
    this.on('#trace-canvas','keydown',e=>{
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();this.move((e.key==='ArrowRight'?1:-1)*this.duration/2);}
      else if(e.key===' '){e.preventDefault();this.playTimer?this.pause():this.play();}
      else if(e.key==='Home'){e.preventDefault();this.pause();this.start=0;this.render();}
      else if(e.key==='End'){e.preventDefault();this.pause();this.start=this.spec.duration_seconds-this.duration;this.render();}
    });
    this.on('#trace-canvas','pointermove',e=>this.cursor(e));
    this.on('#trace-canvas','pointerleave',()=>{$('#trace-cursor').hidden=true;});
    document.querySelectorAll('[data-event]').forEach(button=>button.addEventListener('click',()=>{this.pause();this.start=clamp(Number(button.dataset.event)-this.duration/2,0,this.spec.duration_seconds-this.duration);this.render();},{signal:this.abort.signal}));
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.pause();},{signal:this.abort.signal});
  }
  reset() {
    this.pause();this.start=0;this.duration=this.defaultDuration;this.scale=100;this.montage='reference';this.negativeUp=true;this.preset='111';
    this.attributionEnabled=false;this.attributionModel='ddc';this.attributionFinding=this.bundle.defaultAttributionOutcome;
    $('#attribution-enabled').checked=false;$('#attribution-model').value=this.attributionModel;$('#attribution-finding').value=this.attributionFinding;this.updateAttributionStatus();
    $('#trace-window').value=String(this.defaultDuration);$('#trace-scale').value='100';$('#trace-polarity').value='up';
    ['#filter-hp','#filter-lp','#filter-notch'].forEach(id=>{$(id).checked=true;});
    this.render();
  }
  move(amount) {this.pause();this.start=clamp(this.start+amount,0,this.spec.duration_seconds-this.duration);this.render();}
  play() {
    if(this.start>=this.spec.duration_seconds-this.duration)this.start=0;
    $('#trace-play').setAttribute('aria-pressed','true');$('#trace-play').setAttribute('aria-label','Pause EEG');$('#trace-play use').setAttribute('href','#i-pause');
    this.lastTick=performance.now();
    this.playTimer=setInterval(()=>{
      const now=performance.now(),delta=(now-this.lastTick)/1000;this.lastTick=now;
      this.start=clamp(this.start+delta,0,this.spec.duration_seconds-this.duration);
      this.render();
      if(this.start>=this.spec.duration_seconds-this.duration)this.pause();
    },200);
  }
  pause() {clearInterval(this.playTimer);this.playTimer=null;$('#trace-play').setAttribute('aria-pressed','false');$('#trace-play').setAttribute('aria-label','Play EEG');$('#trace-play use').setAttribute('href','#i-play');}
  async render() {
    if(this.destroyed)return;
    const revision=++this.revision;
    $('#trace-time').textContent=`${timeLabel(this.start)} - ${timeLabel(this.start+this.duration)}`;
    $('#trace-position').max=String(this.spec.duration_seconds-this.duration);
    $('#trace-position').value=String(this.start);
    $('#trace-position').setAttribute('aria-valuetext',`${timeLabel(this.start)} to ${timeLabel(this.start+this.duration)} of ${timeLabel(this.spec.duration_seconds)}`);
    $('#trace-prev').disabled=this.start<=0;
    $('#trace-next').disabled=this.start>=this.spec.duration_seconds-this.duration;
    $('#trace-error').hidden=true;
    const loadTimer=setTimeout(()=>{if(revision===this.revision&&!this.destroyed)$('#trace-loading').hidden=false;},100);
    try {
      const trace=await this.client.getTrace({start:this.start,duration:this.duration,preset:this.preset,signal:this.abort.signal});
      if(this.destroyed||revision!==this.revision)return;
      this.trace=trace;this.makeRows();this.draw();this.drawOverview();
      $('#trace-canvas').dataset.preset=trace.preset;
      $('#trace-canvas').dataset.start=trace.start.toFixed(3);
    } catch(error) {
      if(error.name==='AbortError'||this.destroyed||revision!==this.revision)return;
      this.pause();this.trace=null;this.updateAttributionStatus();this.displayRows=[];this.canvas.getContext('2d').clearRect(0,0,this.canvas.width,this.canvas.height);this.canvas.dataset.preset='unavailable';$('#trace-error').textContent=`The trace could not be loaded. ${error.message}`;$('#trace-error').hidden=false;
    } finally {
      clearTimeout(loadTimer);
      if(revision===this.revision&&!this.destroyed)$('#trace-loading').hidden=true;
    }
  }
  makeRows() {
    if(!this.trace)return;
    this.displayRows=this.trace.rows;this.rowLabels=this.trace.channels;
    const source=this.bundle.caseId;
    $('#trace-source').textContent=source;
    this.canvas.setAttribute('aria-label',`${source} EEG, ${this.rowLabels.length} channels, ${timeLabel(this.trace.start)} to ${timeLabel(this.trace.start+this.trace.duration)}. Left and right arrows move; space plays or pauses.`);
  }
  draw() {
    if(!this.trace||this.destroyed)return;
    this.updateAttributionStatus();
    const {context:c,width:w,height:h}=fitCanvas(this.canvas);
    if(!w||!h)return;
    const left=this.montage==='bipolar'?68:51,right=18,top=27,bottom=24;
    const width=w-left-right,rowH=(h-top-bottom)/this.displayRows.length;
    this.geometry={left,right,top,bottom,width,rowH,w,h};
    c.clearRect(0,0,w,h);
    c.fillStyle='#080f1b';c.fillRect(0,0,w,h);
    const major=this.duration<=10?1:2;
    c.textAlign='center';c.font='8px ui-monospace,Consolas,monospace';
    const firstGrid=Math.ceil(this.trace.start/major)*major;
    for(let sec=firstGrid;sec<=this.trace.start+this.trace.duration;sec+=major){
      const x=left+(sec-this.trace.start)/this.trace.duration*width;
      c.strokeStyle='#1b293c';c.lineWidth=.65;c.beginPath();c.moveTo(x,top-5);c.lineTo(x,h-bottom+3);c.stroke();
      c.fillStyle='#788ba5';c.fillText(timeLabel(sec),x,14);
    }
    const attribution=this.activeAttribution?this.bundle.deepAttributions.pairs[this.attributionModel][this.attributionFinding]:null;
    const binSeconds=1;
    this.displayRows.forEach((values,row)=>{
      const y=top+(row+.5)*rowH;
      if(attribution){
        const first=Math.floor(this.trace.start/binSeconds),last=Math.ceil((this.trace.start+this.trace.duration)/binSeconds);
        for(let bin=first;bin<Math.min(last,attribution[row].length);bin++){
          const from=Math.max(this.trace.start,bin*binSeconds),to=Math.min(this.trace.start+this.trace.duration,(bin+1)*binSeconds);
          const x=left+(from-this.trace.start)/this.trace.duration*width,ww=(to-from)/this.trace.duration*width;
          const value=attribution[row][bin];if(!Number.isFinite(value))continue;
          {const alpha=Math.min(.78,Math.abs(value)/0.105*.78);c.fillStyle=value>=0?`rgba(208,88,83,${alpha.toFixed(3)})`:`rgba(72,137,210,${alpha.toFixed(3)})`;}
          c.fillRect(x,top+row*rowH+1,ww,rowH-2);
        }
      }
      c.strokeStyle='#142132';c.lineWidth=.6;c.beginPath();c.moveTo(left,y);c.lineTo(w-right,y);c.stroke();
      c.fillStyle='#99adc7';c.textAlign='right';c.font=`${this.montage==='bipolar'?8:9}px ui-monospace,Consolas,monospace`;c.fillText(this.rowLabels[row],left-10,y+3);
      c.save();c.beginPath();c.rect(left,top+row*rowH,width,rowH);c.clip();
      c.strokeStyle=row%4===0?'#a1ddda':'#73b9b8';c.lineWidth=.8;c.beginPath();
      const perPixel=values.length/width,scale=(this.negativeUp?1:-1)*rowH/this.scale;
      if(perPixel>2){
        // Preserve the local min/max rather than skipping samples and hiding transients.
        for(let px=0;px<width;px++){
          const lo=Math.floor(px*perPixel),hi=Math.min(values.length,Math.ceil((px+1)*perPixel));
          let min=Infinity,max=-Infinity;
          for(let i=lo;i<hi;i++){min=Math.min(min,values[i]);max=Math.max(max,values[i]);}
          c.moveTo(left+px,y+min*scale);c.lineTo(left+px,y+max*scale);
        }
      }else{
        for(let i=0;i<values.length;i++){const x=left+i/(values.length-1)*width,yy=y+values[i]*scale;i?c.lineTo(x,yy):c.moveTo(x,yy);}
      }
      c.stroke();c.restore();
    });
    c.font='8px ui-monospace,Consolas,monospace';
    for(const event of this.spec.events){
      if(event.time<this.trace.start||event.time>this.trace.start+this.trace.duration)continue;
      const x=left+(event.time-this.trace.start)/this.trace.duration*width;
      c.setLineDash([3,4]);c.strokeStyle='rgba(242,193,78,.5)';c.lineWidth=.8;c.beginPath();c.moveTo(x,top);c.lineTo(x,h-bottom);c.stroke();c.setLineDash([]);
      c.fillStyle='#bba365';c.textAlign=x>w*.6?'right':'left';c.fillText(event.label,x+(x>w*.6?-4:4),h-8);
    }
    c.textAlign='right';c.fillStyle='#647f96';c.font='8px ui-monospace,Consolas,monospace';c.fillText(`${this.scale} uV / row`,w-right,h-8);
  }
  cursor(event) {
    if(!this.geometry||!this.trace)return;
    const rect=this.canvas.getBoundingClientRect();
    const x=event.clientX-rect.left,y=event.clientY-rect.top,g=this.geometry;
    if(x<g.left||x>g.w-g.right||y<g.top||y>g.h-g.bottom){$('#trace-cursor').hidden=true;return;}
    const row=clamp(Math.floor((y-g.top)/g.rowH),0,this.displayRows.length-1);
    const sample=clamp(Math.floor((x-g.left)/g.width*this.displayRows[row].length),0,this.displayRows[row].length-1);
    const time=this.trace.start+sample/this.trace.fs;
    const tip=$('#trace-cursor');tip.textContent=`${this.rowLabels[row]} / ${timeLabel(time,true)} / ${this.displayRows[row][sample].toFixed(1)} uV`;
    if(this.activeAttribution){const rows=this.bundle.deepAttributions.pairs[this.attributionModel][this.attributionFinding];const value=rows[row][Math.floor(time)];tip.textContent+=Number.isFinite(value)?` / IG ${value.toFixed(4)}`:' / IG unavailable';}
    tip.style.left=`${clamp(x+12,5,Math.max(5,g.w-225))}px`;tip.style.top=`${Math.max(5,y-31)}px`;tip.hidden=false;
  }
  drawOverview() {
    if(this.destroyed)return;
    const {context:c,width:w,height:h}=fitCanvas(this.overview);
    if(!w)return;
    c.clearRect(0,0,w,h);
    const envelope=this.bundle.kind==='approved-example'?Array.from({length:120},(_,i)=>{const a=Math.floor(i*this.bundle.trace.rows[0].length/120),b=Math.floor((i+1)*this.bundle.trace.rows[0].length/120);let max=0;for(const row of this.bundle.trace.rows)for(let j=a;j<b;j++)max=Math.max(max,Math.abs(row[j]));return Math.min(1,max/200);}):this.bundle.overview.amplitude;
    c.strokeStyle='#3b696f';c.lineWidth=1;
    for(let i=0;i<envelope.length;i++){const x=i/envelope.length*w,a=envelope[i]*(h/2-3);c.beginPath();c.moveTo(x,h/2-a);c.lineTo(x,h/2+a);c.stroke();}
    const x=this.start/this.spec.duration_seconds*w,ww=this.duration/this.spec.duration_seconds*w;
    c.fillStyle='rgba(45,212,191,.12)';c.fillRect(x,0,ww,h);c.strokeStyle='#2dd4bf';c.lineWidth=1;c.strokeRect(x+.5,.5,Math.max(1,ww-1),h-1);
    this.spec.events.forEach(event=>{const xx=event.time/this.spec.duration_seconds*w;c.fillStyle='#f2c14e';c.beginPath();c.moveTo(xx,0);c.lineTo(xx-3,5);c.lineTo(xx+3,5);c.closePath();c.fill();});
  }
  destroy(){this.destroyed=true;this.pause();this.abort.abort();this.observer.disconnect();this.revision++;$('#trace-loading').hidden=true;$('#trace-cursor').hidden=true;}
}
