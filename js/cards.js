// ประกอบแผ่นกระดาษหลักฐาน/สมมติฐาน
import { edges, hash, rng } from './paper.js';
import { getImage } from './images.js';
import { LINK_KINDS } from './model.js';

export function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}

export function svg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

const loaded = new Map();
const broken = new Set();

/** คืน null = ไม่มีภาพ, '' = กำลังรอรับภาพ, อื่น ๆ = src */
export function resolveImage(img, onReady) {
  if (!img || broken.has(img)) return null;
  if (!img.startsWith('local:')) return img;
  const id = img.slice(6);
  if (loaded.has(id)) return loaded.get(id);
  getImage(id).then((data) => {
    if (data && !loaded.has(id)) {
      loaded.set(id, data);
      onReady?.();
    }
  });
  return '';
}

export function markBroken(img) {
  broken.add(img);
}

function scribble(seed) {
  const r = rng(seed);
  const s = svg('svg', { class: 'scribble', viewBox: '0 0 160 10', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  s.append(svg('path', { d: `M2 ${4 + r() * 3} C 40 ${r() * 6}, 90 ${5 + r() * 5}, 158 ${2 + r() * 4} M 18 ${8 + r()} Q 80 ${5 + r() * 3}, 132 ${7 + r() * 2}` }));
  return s;
}

// ลายนิ้วมือจาง ๆ ใช้ตกแต่งแผ่นที่ไม่มีภาพ
function fingerprint(seed) {
  const r = rng(seed);
  const s = svg('svg', { class: 'print', viewBox: '0 0 100 130', 'aria-hidden': 'true' });
  for (let i = 1; i <= 11; i++) {
    const rx = i * 4;
    const ry = i * 5.4;
    s.append(svg('ellipse', { cx: 50 + r() * 3, cy: 66 + r() * 4 - i * 0.6, rx, ry, 'stroke-dasharray': `${14 + r() * 40} ${3 + r() * 7}`, transform: `rotate(${r() * 14 - 7} 50 65)` }));
  }
  return s;
}

function paperclip() {
  const s = svg('svg', { class: 'clip', viewBox: '0 0 24 64', 'aria-hidden': 'true' });
  s.append(svg('path', { d: 'M17 16v34a6.5 6.5 0 0 1-13 0V11a9 9 0 0 1 18 0v37', fill: 'none' }));
  return s;
}

/** เนื้อหาบนกระดาษ ใช้ทั้งการ์ดบนกระดานและหน้าเปิดดูแบบเต็ม */
export function content(e, { src = null, chips = [], full = false, onImageError } = {}) {
  const by = e.by && el('p', { class: 'by', text: `บันทึกโดย ${e.by}` });
  const detail = e.detail && el('p', { class: 'detail', text: e.detail });
  if (e.type === 'theory') {
    return [
      el('p', { class: 'kind', text: 'สมมติฐาน' }),
      el('h3', { class: 'title', text: e.title }),
      scribble(hash(e.id)),
      detail,
      !full &&
        el(
          'ul',
          { class: 'chips' },
          chips.map((c) => el('li', { class: `chip ${c.kind}`, 'data-open': c.id, title: LINK_KINDS[c.kind] }, el('span', { text: c.title }))),
          !chips.length && el('li', { class: 'drop-note', text: 'ลากหลักฐานมาวางที่นี่' }),
        ),
      by,
    ];
  }
  if (src !== null) {
    const photo = el(
      'div',
      { class: 'photo' },
      src
        ? el('img', { src, alt: e.title, draggable: 'false', referrerpolicy: 'no-referrer', onerror: onImageError })
        : el('span', { class: 'waiting', text: 'กำลังรับภาพจากเพื่อนในห้อง…' }),
    );
    return [photo, el('h3', { class: 'title', text: e.title }), detail, by];
  }
  return [
    fingerprint(hash(e.id)),
    el('span', { class: 'stamp', text: 'หลักฐาน' }),
    el('h3', { class: 'title', text: e.title }),
    scribble(hash(e.id) + 1),
    detail,
    e.img && el('p', { class: 'by', text: 'โหลดภาพจากลิงก์ไม่ได้' }),
    by,
  ];
}

export function paperClass(e, src) {
  const style = e.type === 'theory' ? 'theory' : e.paper;
  const layout = e.type === 'theory' ? '' : src !== null ? 'has-img' : e.detail ? 'textual' : 'textual title-only';
  return `${e.type} paper-${style} ${layout}${e.prop || e.type === 'prop' ? ' from-prop' : ''}`;
}

/** ห่อเนื้อหาด้วยกระดาษขอบไม่เรียบ */
export function sheet(e, kids) {
  const seed = hash(e.id);
  const r = rng(seed + 99);
  const style = e.type === 'theory' ? 'theory' : e.paper;
  const curl = style !== 'kraft' && r() < 0.6 ? 20 + Math.floor(r() * 10) : 0;
  const shape = edges(seed, style, { curl });
  const stain = r() < 0.4 ? `--sx:${Math.floor(15 + r() * 70)}%;--sy:${Math.floor(50 + r() * 45)}%;` : '';
  const rim = el('div', { class: 'rim' });
  rim.style.clipPath = shape.rim;
  const face = el('div', { class: 'face', style: `${stain}--crease:${Math.floor(r() * 180)}deg;--crease-at:${Math.floor(30 + r() * 40)}%` }, kids);
  face.style.clipPath = shape.face;
  return el('div', { class: 'sheet' }, rim, face, curl ? el('i', { class: 'curl', style: `width:${curl}px;height:${curl}px` }) : null);
}
