const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
let phase = 0;

function draw() {
  const w = innerWidth, h = innerHeight;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * scale;
  canvas.height = h * scale;
  ctx.scale(scale, scale);
  const sky = ctx.createLinearGradient(0, 0, w, h);
  sky.addColorStop(0, '#211b2b');
  sky.addColorStop(0.65, '#2d1d3c');
  sky.addColorStop(1, '#47304f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  for (let row = 0; row < 83; row++) {
    const depth = row / 82;
    ctx.beginPath();
    for (let x = -4; x <= w + 4; x += 3) {
      const u = x / w;
      const ridge = Math.exp(-((u - 0.83 + depth * 0.28) ** 2) * 7);
      const wave = Math.sin(9 * u - depth * 4 + phase) * 0.06;
      const y = h * (0.66 + depth * 0.39 - ridge * (0.40 + wave)
        * Math.sin(Math.PI * (0.24 + depth * 0.74))) + 8 * Math.sin(depth * 15 + u * 5);
      if (x === -4) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'hsla(' + (267 + 26 * depth) + ', 82%, ' + (78 - depth * 17) + '%, ' + (0.38 + 0.42 * depth) + ')';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}
document.querySelector('#tune').onclick = () => { phase += 1.7; draw(); };
addEventListener('resize', draw);
draw();
