// สร้างพื้นผิวกระดาษ ไม้ก๊อก และขอบกระดาษฉีก/โค้งเว้า ด้วยโค้ดทั้งหมด (ไม่ใช้ไฟล์ภาพ)
export function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// วาดลายให้ต่อกันได้ไม่เห็นรอย: จุดที่ล้นขอบจะวาดซ้ำอีกฝั่ง
function tile(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const wrap = (x, y, r, paint) => {
    for (const dx of [-size, 0, size])
      for (const dy of [-size, 0, size]) {
        const px = x + dx;
        const py = y + dy;
        if (px > -r && px < size + r && py > -r && py < size + r) paint(px, py);
      }
  };
  draw(g, wrap);
  return `url(${c.toDataURL('image/png')})`;
}

export function installTextures() {
  const r = rng(7);
  const root = document.documentElement.style;

  root.setProperty(
    '--grain',
    tile(240, (g, wrap) => {
      for (let i = 0; i < 2600; i++) {
        g.fillStyle = r() < 0.5 ? `rgba(90,60,25,${r() * 0.16})` : `rgba(255,252,240,${r() * 0.3})`;
        g.fillRect(r() * 240, r() * 240, 1 + r(), 1 + r());
      }
      for (let i = 0; i < 260; i++) {
        const x = r() * 240;
        const y = r() * 240;
        const a = r() * Math.PI;
        const len = 3 + r() * 9;
        g.strokeStyle = `rgba(100,70,35,${0.04 + r() * 0.1})`;
        g.lineWidth = 0.6;
        wrap(x, y, len, (px, py) => {
          g.beginPath();
          g.moveTo(px, py);
          g.quadraticCurveTo(px + Math.cos(a) * len * 0.5 + 2, py + Math.sin(a) * len * 0.5, px + Math.cos(a) * len, py + Math.sin(a) * len);
          g.stroke();
        });
      }
      for (let i = 0; i < 14; i++) {
        const x = r() * 240;
        const y = r() * 240;
        const rad = 14 + r() * 30;
        wrap(x, y, rad, (px, py) => {
          const grad = g.createRadialGradient(px, py, 0, px, py, rad);
          grad.addColorStop(0, 'rgba(130,90,35,0.07)');
          grad.addColorStop(1, 'rgba(130,90,35,0)');
          g.fillStyle = grad;
          g.fillRect(px - rad, py - rad, rad * 2, rad * 2);
        });
      }
    }),
  );

  root.setProperty(
    '--cork',
    tile(512, (g, wrap) => {
      g.fillStyle = '#a97a4c';
      g.fillRect(0, 0, 512, 512);
      const colors = ['#7d5331', '#bd915f', '#8f6139', '#c9a272', '#6b4426', '#b38455'];
      for (let i = 0; i < 9000; i++) {
        const x = r() * 512;
        const y = r() * 512;
        const rx = 0.8 + r() * r() * 5;
        const ry = rx * (0.4 + r() * 0.6);
        const a = r() * Math.PI;
        g.fillStyle = colors[(r() * colors.length) | 0];
        g.globalAlpha = 0.35 + r() * 0.5;
        wrap(x, y, rx, (px, py) => {
          g.beginPath();
          g.ellipse(px, py, rx, ry, a, 0, Math.PI * 2);
          g.fill();
        });
      }
    }),
  );

  root.setProperty(
    '--felt',
    tile(256, (g) => {
      g.fillStyle = '#263f3d';
      g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 9000; i++) {
        g.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${r() * 0.22})` : `rgba(170,215,200,${r() * 0.09})`;
        const x = r() * 256;
        const y = r() * 256;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + r() * 4 - 2, y + r() * 4 - 2);
        g.stroke();
      }
    }),
  );
}

// ลักษณะขอบของกระดาษแต่ละชนิด: n จุดต่อด้าน, bow ความเว้า, wave ความเป็นคลื่น, jag ความฉีก
const STYLES = {
  aged: { all: { n: 26, bow: 3.5, wave: 2.2, jag: 2.2 } },
  lined: { top: { n: 46, bow: 0, wave: 2, jag: 8 }, all: { n: 16, bow: 1.5, wave: 0.6, jag: 0.8 } },
  kraft: { all: { n: 32, bow: 1.5, wave: 1.2, jag: 4.5 } },
  news: { top: { n: 40, bow: 0, wave: 2.5, jag: 5 }, bottom: { n: 40, bow: 1, wave: 2.5, jag: 6 }, all: { n: 14, bow: 2.5, wave: 0.5, jag: 0.6 } },
  theory: { top: { n: 44, bow: 1, wave: 2.5, jag: 7 }, all: { n: 22, bow: 4, wave: 1.4, jag: 1.4 } },
};

export function edges(seed, style, { curl = 0 } = {}) {
  const r = rng(seed);
  const spec = STYLES[style] || STYLES.aged;
  const side = (name) => {
    const s = spec[name] || spec.all;
    const phase = r() * 6.28;
    const freq = 1 + r() * 2.2;
    return Array.from({ length: s.n + 1 }, (_, i) => {
      const t = i / s.n;
      const off = Math.sin(Math.PI * t) * s.bow + (Math.sin(t * freq * 6.28 + phase) + 1) * 0.5 * s.wave + r() * s.jag;
      return { t, off, rim: s.jag > 3 ? 1 + r() * 2.6 : 0.8 };
    });
  };
  const sides = { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left') };
  const f = (v) => v.toFixed(1);

  const build = (inner) => {
    const o = (p) => f(p.off + (inner ? p.rim : 0));
    const { top, right, bottom, left } = sides;
    const pts = [`${o(left[0])}px ${o(top[0])}px`];
    for (const p of top.slice(1, -1)) pts.push(`${f(p.t * 100)}% ${o(p)}px`);
    pts.push(`calc(100% - ${o(right[0])}px) ${o(top.at(-1))}px`);
    for (const p of right.slice(1, -1)) if (!curl || p.t < 0.78) pts.push(`calc(100% - ${o(p)}px) ${f(p.t * 100)}%`);
    if (curl) {
      pts.push(`calc(100% - 3px) calc(100% - ${curl}px)`, `calc(100% - ${curl}px) calc(100% - 3px)`);
    } else {
      pts.push(`calc(100% - ${o(right.at(-1))}px) calc(100% - ${o(bottom.at(-1))}px)`);
    }
    for (const p of bottom.slice(1, -1).reverse()) if (!curl || p.t < 0.84) pts.push(`${f(p.t * 100)}% calc(100% - ${o(p)}px)`);
    pts.push(`${o(left.at(-1))}px calc(100% - ${o(bottom[0])}px)`);
    for (const p of left.slice(1, -1).reverse()) pts.push(`${o(p)}px ${f(p.t * 100)}%`);
    return `polygon(${pts.join(',')})`;
  };

  return { rim: build(false), face: build(true) };
}
