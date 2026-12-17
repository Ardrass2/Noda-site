/* The two endpoints are drawn locally at the display's pixel density. */
(() => {
  const canvas = document.getElementById('wave');
  const g = canvas.getContext('2d');
  if (!g) return;
  const tau = 2 * Math.PI;
  const orange = '#ff7843', violet = '#9b86ff';

  function disc(x, y, r, color, opacity = 1) {
    g.globalAlpha = opacity;
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, tau);
    g.fill();
    g.globalAlpha = 1;
  }
  function aura(x, y, r, color, opacity) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, color + '00');
    disc(x, y, r, grad, opacity);
  }
  function ring(x, y, r, color, width, opacity) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.globalAlpha = opacity;
    g.beginPath();
    g.arc(x, y, r, 0, tau);
    g.stroke();
    g.globalAlpha = 1;
  }
  function endpoint(x, color, left) {
    const y = 140, side = left ? 1 : -1;
    const light = left ? '#ffb083' : '#d2c2ff';
    aura(x,y,140,color,.22);
    for (const r of [78, 99, 121]) ring(x,y,r,color,.9,(143-r)/380);
    for (const [radius, angle, size] of [[121,3.54,2.4],[99,.86,3.2],[78,4.24,2.2],[99,2.62,4],[121,5.25,2]]) {
      const px = x + side * radius * Math.cos(angle), py = y + side * radius * Math.sin(angle);
      aura(px,py,size*5,color,.4);
      disc(px,py,size,color);
      disc(px,py,size*.51,light);
    }
    const sphere = g.createRadialGradient(x-side*12,y-19,4,x,y,66);
    sphere.addColorStop(0,left ? '#693120':'#383068');
    sphere.addColorStop(.6,left ? '#341b1c':'#231f41');
    sphere.addColorStop(.86,left ? '#59231c':'#39266f');
    sphere.addColorStop(1,color);
    aura(x,y,96,color,.4);
    disc(x,y,65,sphere);
    ring(x,y,65,light,1.3,.96);
    for (let j = 0; j < 19; j++) {
      const phi = .26 + j * .07, radius = 65 * Math.sin(phi);
      const n = Math.round(radius*.95);
      for (let k = 0; k < n; k++) {
        const a = k*tau/n + side*j*.091;
        disc(x+radius*Math.cos(a),y+radius*Math.sin(a),.8,light,.05+.4*(j/19)**2);
      }
    }
    g.save();
    g.translate(x,y);
    g.strokeStyle = left ? '#ffb68f' : '#c8baff';
    g.lineWidth = 3.4;
    g.lineJoin = g.lineCap = 'round';
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.stroke(new Path2D(left
      ? 'M-23 11V-13Q-23 -18 -18 -18H18Q23 -18 23 -13V11ZM-28 17H28'
      : 'M-9 -24H9Q15 -24 15 -18V18Q15 24 9 24H-9Q-15 24 -15 18V-18Q-15 -24 -9 -24M-3 17H3'));
    g.restore();
  }

  function draw() {
    const width = canvas.clientWidth;
    if (!width) return;
    canvas.width = Math.round(width * Math.min(3, window.devicePixelRatio || 1));
    canvas.height = Math.round(canvas.width/3);
    g.setTransform(canvas.width/840,0,0,canvas.height/280,0,0);
    const flow = g.createLinearGradient(285,0,555,0);
    [orange,'#ff9b61','#e888b5','#b292ff',violet].forEach((color,i) => flow.addColorStop(i/4,color));
    let seed = 449;
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i=0; i<270; i++) {
      const x = rand()*700+70;
      const spread = x<300 || x>540 ? 105 : 59;
      const y = 140 + (rand()*2-1)*spread;
      disc(x,y,rand()*1.25+.3,flow,rand()*.65);
    }
    function wave(t,k) {
      return 140 + Math.sin(t*Math.PI) * (31*Math.sin(t*8 + k*3.2) + k*20);
    }
    for (let i=0; i<43; i++) {
      const k = i/21 - 1;
      g.beginPath();
      for (let j=0; j<=180; j++) {
        const t = j/180;
        g.lineTo(308+t*224, wave(t,k));
      }
      g.strokeStyle = flow;
      g.lineWidth = i%14 === 0 ? 1.65 : .7;
      g.globalAlpha = i%14 === 0 ? .98 : .42;
      g.stroke();
    }
    for (let i=0; i<110; i++) {
      const t=rand();
      disc(308+224*t,wave(t,rand()*2-1),rand()*1.5+.45,flow,.85);
    }
    endpoint(253,orange,true);
    endpoint(587,violet,false);
  }
  new ResizeObserver(draw).observe(canvas);
})();
