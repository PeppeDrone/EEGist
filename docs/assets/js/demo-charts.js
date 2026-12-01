const NS = 'http://www.w3.org/2000/svg';

export function svgElement(tag, attributes = {}, text = null) {
  const node = document.createElementNS(NS, tag);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  if (text !== null) node.textContent = text;
  return node;
}

export function node(tag, className = '', text = null) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== null) element.textContent = text;
  return element;
}

export function drawDecorativeWave(svg, color = '#2dd4bf', rows = 3) {
  const box = svg.viewBox.baseVal;
  const W = box.width, H = box.height;
  for (let row = 0; row < rows; row++) {
    let d = '';
    for (let i = 0; i <= 300; i++) {
      const x = i / 300 * W;
      const envelope = Math.sin(Math.PI * i / 300) ** 1.2;
      const v = Math.sin(i * .49 + row) * 3 + Math.sin(i * .17 + row * 2) * 1.9 + Math.sin(i * 1.1 + row) * 1.3;
      const y = (row + .5) * H / rows + v * envelope * (rows === 1 ? 2.5 : 1.4);
      d += `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
    }
    svg.append(svgElement('path', { d, fill: 'none', stroke: color, 'stroke-width': 1, opacity: row === 1 || rows === 1 ? .8 : .3 }));
  }
}
