import { svgElement } from './demo-charts.js';

// Schematic 10-20 scalp view, not an anatomical or source-localization map.
const electrodes = {
  Fp1:[24,13], Fp2:[40,13], F7:[12,24], F3:[23,24], Fz:[32,24], F4:[41,24], F8:[52,24],
  T3:[10,37], C3:[22,37], Cz:[32,37], C4:[42,37], T4:[54,37],
  T5:[13,49], P3:[23,49], Pz:[32,49], P4:[41,49], T6:[51,49], O1:[24,59], Oz:[32,62], O2:[40,59],
};
export function scalp(channels, contrast=false) {
  const svg=svgElement('svg',{viewBox:'0 0 64 72',class:'roi-head','aria-hidden':'true'});
  svg.append(svgElement('ellipse',{cx:32,cy:36,rx:25,ry:30,fill:'none',stroke:'#526679','stroke-width':1.2}));
  svg.append(svgElement('path',{d:'M27 7L32 2L37 7M7 28Q1 30 4 41L7 44M57 28Q63 30 60 41L57 44',fill:'none',stroke:'#526679','stroke-width':1.2}));
  for(const [name,[x,y]] of Object.entries(electrodes)) {
    const inROI=channels.includes(name);
    svg.append(svgElement('circle',{cx:x,cy:y,r:inROI?2.8:1.7,fill:inROI?(contrast&&x>32?'#e58a6e':'currentColor'):'#40536a',opacity:inROI?1:.62}));
  }
  if(contrast)svg.append(svgElement('text',{x:32,y:40,'text-anchor':'middle',fill:'#e9eef5','font-size':12,'font-weight':'bold'},'−'));
  return svg;
}
