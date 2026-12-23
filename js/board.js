// หน้ากระดาน: แสดงผล ลากวาง ผูกด้าย และย้ายของจากกระดานส่วนตัวขึ้นกระดานรวม
import { connect, recipients, MODAL_ID } from './env.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';
import { saveImage, getImage, onImageSaved } from './images.js';
import { uid, stamp, sanitize, LINK_KINDS } from './model.js';
import { installTextures, hash, rng } from './paper.js';
import { el, svg, content, sheet, paperClass, resolveImage, markBroken } from './cards.js';
import { openForm, openDetail, openLinkEditor, openBackup, confirmBox, toast } from './dialogs.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const world = $('world');
const cardLayer = $('cards');
const yarnLayer = $('yarn');
const tagLayer = $('tags');
const BOARDS = ['shared', 'mine'];
const WIDTH = { evidence: 232, theory: 290 };

installTextures();
const env = await connect();
const store = createStore(env.room);
const peeking = () => board.startsWith('p-'); // GM กำลังดูกระดานของผู้เล่น
const sync = createSync({ broadcast: env.broadcast, store, answer: false, onMove: remoteMove });

let board = 'shared';
let selected = null;
let linkMode = false;
let linkFrom = null;
let gesture = null;
const cards = new Map(); // id → { node, sig }
const views = {};

// ---------------------------------------------------------------- ข้อมูล

const alive = (e) => e && !e.del;

/** บันทึก และถ้าเป็นกระดานรวมก็ส่งให้ทุกคน */
function save(name, entities) {
  const changed = store.put(name, entities);
  if (name === 'shared' && changed.length) sync.sendItems(changed);
  return changed;
}

const linkId = (a, b) => `l_${[a, b].sort().join('_')}`;

function createLink(a, b, name = board) {
  if (a === b) return;
  const id = linkId(a, b);
  const prev = store.get(name, id);
  if (alive(prev)) return toast('สองแผ่นนี้ผูกด้ายกันอยู่แล้ว');
  save(name, [{ id, type: 'link', a, b, kind: 'rel', label: '', t: stamp(prev?.t) }]);
  const [x, y] = [store.get(name, a), store.get(name, b)];
  const attached = x?.type !== y?.type;
  toast(attached ? 'แนบหลักฐานกับสมมติฐานแล้ว' : 'ผูกด้ายแล้ว', {
    label: 'ตั้งความสัมพันธ์',
    run: () => editLink(id),
  });
}

function cutLink(id, name = board) {
  const l = store.get(name, id);
  if (alive(l)) save(name, [{ ...l, del: true, t: stamp(l.t) }]);
}

function editLink(id) {
  const name = board;
  const l = store.get(name, id);
  if (!alive(l)) return;
  openLinkEditor(l, [store.get(name, l.a)?.title, store.get(name, l.b)?.title], {
    onSave: (patch) => save(name, [{ ...store.get(name, id), ...patch, t: stamp(store.get(name, id).t) }]),
    onDelete: () => cutLink(id, name),
  });
}

async function remove(id) {
  const name = board;
  const e = store.get(name, id);
  if (!alive(e)) return;
  const where = name === 'shared' ? 'ออกจากกระดานรวม (ทุกคนจะไม่เห็นอีก)' : 'ออกจากกระดานของคุณ';
  if (!(await confirmBox(`ลบ “${e.title}” ${where}?`, 'ลบ'))) return;
  const attached = store.links(name).filter((l) => l.a === id || l.b === id);
  save(name, [
    { ...e, del: true, title: '', detail: '', img: '', t: stamp(e.t) },
    ...attached.map((l) => ({ ...l, del: true, t: stamp(l.t) })),
  ]);
  selected = null;
  toast('ลบแล้ว', {
    label: 'เอาคืน',
    run: () => {
      const now = store.all(name);
      save(name, [e, ...attached].map((x) => ({ ...x, del: false, t: stamp(now[x.id]?.t), pt: stamp(now[x.id]?.pt) })));
    },
  });
}

async function editEntity(id) {
  const name = board;
  const e = store.get(name, id);
  if (!alive(e)) return;
  const out = await openForm({ type: e.type, entity: e, obr: env.obr });
  const latest = store.get(name, id);
  if (!out || !latest) return;
  if (latest.del) return toast('มีคนลบแผ่นนี้ไประหว่างที่แก้');
  const patch = e.type === 'evidence' ? out : { title: out.title, detail: out.detail };
  save(name, [{ ...latest, ...patch, t: stamp(latest.t) }]);
}

async function addEntity(type) {
  const name = board;
  const out = await openForm({ type, obr: env.obr });
  if (!out) return;
  const id = uid();
  const spot = freeSpot(name, type);
  const now = stamp();
  save(name, [{ id, type, ...out, by: env.name, ...spot, z: now, pt: now, t: now }]);
  select(id);
}

// ---------------------------------------------------------------- กระดานส่วนตัว ↔ กระดานรวม

// ของที่คัดลอกมาจากกระดานรวมใช้รหัสเดิม ส่งกลับขึ้นไปจะทับแผ่นเดิม ไม่เกิดแผ่นซ้ำ
const sharedIdOf = (mineId, shared = store.all('shared')) => (shared[mineId] ? mineId : `s_${mineId}`);
const fingerprintOf = (e) => JSON.stringify([e.title, e.detail, e.img, e.paper]);

function attachedEvidence(theoryId, name) {
  const data = store.all(name);
  return store
    .links(name)
    .filter((l) => l.a === theoryId || l.b === theoryId)
    .map((l) => data[l.a === theoryId ? l.b : l.a])
    .filter((e) => e?.type === 'evidence');
}

/** คัดลอกจากกระดานของฉันขึ้นกระดานรวม ต้นฉบับยังอยู่ที่เดิม */
async function share(mineId, at) {
  const source = store.get('mine', mineId);
  if (!alive(source)) return null;
  let shared = store.all('shared');
  const sid = sharedIdOf(mineId, shared);
  const existing = shared[sid];

  if (alive(existing) && fingerprintOf(existing) !== fingerprintOf(source)) {
    if (!(await confirmBox(`“${existing.title}” อยู่บนกระดานรวมแล้วและเนื้อหาไม่เหมือนกัน เขียนทับด้วยฉบับของคุณไหม`, 'เขียนทับ'))) return null;
  }

  const list = [source];
  if (source.type === 'theory') {
    const extra = attachedEvidence(mineId, 'mine').filter((e) => !alive(shared[sharedIdOf(e.id, shared)]));
    if (extra.length && (await confirmBox(`สมมติฐานนี้มีหลักฐานที่ยังไม่อยู่บนกระดานรวม ${extra.length} ชิ้น นำขึ้นไปด้วยไหม ทุกคนจะเห็น`, 'เอาไปด้วย', 'เฉพาะสมมติฐาน'))) {
      list.push(...extra);
    }
  }

  shared = store.all('shared');
  let anchor = null;
  const out = list.map((e, i) => {
    const id = sharedIdOf(e.id, shared);
    const prev = shared[id];
    let pos;
    if (i === 0) pos = at || (alive(prev) ? { x: prev.x, y: prev.y } : freeSpot('shared', e.type));
    else pos = { x: anchor.x + ((i - 1) % 3) * 260 - 230, y: anchor.y + 330 + Math.floor((i - 1) / 3) * 320 };
    if (i === 0) anchor = pos;
    const now = stamp(prev?.pt, prev?.t);
    return { ...e, id, del: false, x: pos.x, y: pos.y, z: now, pt: now, t: now };
  });
  save('shared', out);

  // ด้ายที่ปลายทั้งสองข้างขึ้นกระดานรวมแล้ว ก็ตามขึ้นไปด้วย
  const after = store.all('shared');
  const moved = new Set(out.map((e) => e.id));
  const links = [];
  for (const l of store.links('mine')) {
    const a = sharedIdOf(l.a, after);
    const b = sharedIdOf(l.b, after);
    if (!alive(after[a]) || !alive(after[b]) || (!moved.has(a) && !moved.has(b))) continue;
    const id = linkId(a, b);
    links.push({ ...l, id, a, b, t: stamp(after[id]?.t) });
  }
  save('shared', links);
  toast(out.length > 1 ? `ปักขึ้นกระดานรวมแล้ว ${out.length} แผ่น` : 'ปักขึ้นกระดานรวมแล้ว');
  return sid;
}

function copyToMine(id) {
  const e = store.get('shared', id);
  if (!alive(e)) return;
  const mineId = id.startsWith('s_') ? id.slice(2) : id;
  const prev = store.get('mine', mineId);
  if (alive(prev)) return toast('คุณมีแผ่นนี้อยู่ในกระดานของฉันแล้ว');
  const spot = freeSpot('mine', e.type);
  const now = stamp(prev?.t, prev?.pt);
  save('mine', [{ ...e, id: mineId, ...spot, z: now, pt: now, t: now }]);
  toast('คัดลอกไปกระดานของฉันแล้ว');
}

// ---------------------------------------------------------------- แสดงผล

let queued = false;
function scheduleRender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    render();
  });
}

function buildCard(e, src, chips) {
  const node = el(
    'article',
    {
      class: `card ${paperClass(e, src)}`,
      'data-id': e.id,
      tabindex: '0',
      'aria-label': `${e.type === 'theory' ? 'สมมติฐาน' : 'หลักฐาน'} ${e.title}`,
    },
    sheet(
      e,
      content(e, {
        src,
        chips,
        onImageError: () => {
          markBroken(e.img);
          scheduleRender();
        },
      }),
    ),
    el('button', { type: 'button', class: 'pin', title: 'ลากจากหมุดไปยังอีกแผ่นเพื่อผูกด้าย', 'aria-label': 'ผูกด้าย' }),
    el('div', { class: 'tools' }, el('button', { type: 'button', 'data-act': 'open', text: 'เปิดดู' }), el('button', { type: 'button', 'data-act': 'link', text: 'ผูกด้าย' })),
  );
  node.style.setProperty('--tilt', `${(rng(hash(e.id) + 5)() * 4.4 - 2.2).toFixed(2)}deg`);
  return node;
}

function render() {
  const items = store.items(board).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  const links = store.links(board);
  const data = store.all(board);
  const present = new Set();
  const focused = document.activeElement?.closest?.('.card')?.dataset.id;

  items.forEach((e, rank) => {
    present.add(e.id);
    const chips =
      e.type === 'theory'
        ? links
            .filter((l) => l.a === e.id || l.b === e.id)
            .map((l) => ({ link: l, other: data[l.a === e.id ? l.b : l.a] }))
            .filter((c) => c.other.type === 'evidence')
            .map((c) => ({ id: c.other.id, title: c.other.title, kind: c.link.kind }))
        : [];
    const src = e.type === 'evidence' ? resolveImage(e.img, scheduleRender) : null;
    const sig = JSON.stringify([e.type, e.title, e.detail, e.paper, e.by, e.img, src === null ? 0 : src ? 2 : 1, chips]);
    let card = cards.get(e.id);
    if (!card || card.sig !== sig) {
      const node = buildCard(e, src, chips);
      if (card) card.node.replaceWith(node);
      else cardLayer.append(node);
      card = { node, sig };
      cards.set(e.id, card);
    }
    const dragging = gesture?.type === 'drag' && gesture.id === e.id;
    if (!dragging) {
      card.node.style.left = `${e.x}px`;
      card.node.style.top = `${e.y}px`;
      card.node.style.zIndex = rank + 1;
    }
    card.node.classList.toggle('lifted', dragging);
    card.node.classList.toggle('selected', selected === e.id);
    card.node.classList.toggle('link-source', linkFrom === e.id);
  });

  for (const [id, card] of cards) {
    if (present.has(id)) continue;
    card.node.remove();
    cards.delete(id);
  }
  if (focused && document.activeElement === document.body) cards.get(focused)?.node.focus({ preventScroll: true });

  $('empty').hidden = items.length > 0;
  $('empty-title').textContent = board === 'shared' ? 'กระดานรวมยังว่างอยู่' : 'กระดานของคุณยังว่างอยู่';
  $('empty-text').textContent =
    board === 'shared'
      ? 'กด “+ หลักฐาน” หรือลากของจากแฟ้มของฉันมาปักเป็นชิ้นแรก'
      : 'ของในนี้เห็นได้แค่คุณและ GM กด “+ หลักฐาน” หรือ “+ สมมติฐาน” เพื่อเริ่มจด';
  if (peeking()) {
    $('empty-title').textContent = 'ผู้เล่นคนนี้ยังไม่มีอะไรบนกระดาน';
    $('empty-text').textContent = 'ข้อมูลจะอัปเดตเมื่อผู้เล่นอยู่ในห้อง';
  }
  drawYarn();
  renderTray();
}

/** ตำแหน่งหมุดของการ์ดในพิกัดกระดาน */
function pinOf(id) {
  const card = cards.get(id);
  if (!card) return null;
  const n = card.node;
  return { x: parseFloat(n.style.left) + n.offsetWidth / 2, y: parseFloat(n.style.top) + 8 };
}

function curve(a, b) {
  const sag = Math.min(70, Math.hypot(b.x - a.x, b.y - a.y) * 0.1);
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag };
  const at = (t) => ({
    x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
    y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
  });
  // ส่วนที่คลิกได้เว้นบริเวณหมุดทั้งสองปลาย
  const gap = Math.min(0.5, 24 / (Math.hypot(b.x - a.x, b.y - a.y) || 1));
  const hit = Array.from({ length: 13 }, (_, i) => at(gap + ((1 - 2 * gap) * i) / 12));
  return {
    d: `M${a.x} ${a.y} Q${c.x} ${c.y} ${b.x} ${b.y}`,
    hit: `M${hit.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L')}`,
    mid: at(0.5),
  };
}

// หัวหมุดวาดทับด้ายอีกชั้น ด้ายจะดูผูกอยู่ใต้หมุด
function pinHeads(ids) {
  const defs = svg('defs');
  for (const [name, light, base, dark] of [
    ['red', '#ffc1b4', '#c22d35', '#5b0d13'],
    ['gold', '#fff5c4', '#c99a27', '#5e4307'],
  ]) {
    const g = svg('radialGradient', { id: `pin-${name}`, cx: '35%', cy: '30%', r: '70%' });
    g.append(svg('stop', { offset: 0, 'stop-color': light }), svg('stop', { offset: 0.45, 'stop-color': base }), svg('stop', { offset: 1, 'stop-color': dark }));
    defs.append(g);
  }
  yarnLayer.append(defs);
  for (const id of ids) {
    const p = pinOf(id);
    const gold = cards.get(id).node.classList.contains('theory');
    yarnLayer.append(svg('circle', { class: 'head', cx: p.x, cy: p.y, r: 10.5, fill: `url(#pin-${gold ? 'gold' : 'red'})` }));
  }
}

function drawYarn() {
  yarnLayer.replaceChildren();
  tagLayer.querySelectorAll('.tag').forEach((n) => n.remove());
  const tied = new Set();
  for (const l of store.links(board)) {
    const a = pinOf(l.a);
    const b = pinOf(l.b);
    if (!a || !b) continue;
    const { d, hit, mid } = curve(a, b);
    tied.add(l.a).add(l.b);
    const g = svg('g', { class: `string ${l.kind}` });
    g.append(
      svg('path', { class: 'shadow', d, transform: 'translate(3 7)' }),
      svg('path', { class: 'thread', d }),
      svg('path', { class: 'fibre', d }),
      svg('path', { class: 'yarn-hit', d: hit, 'data-link': l.id }),
    );
    yarnLayer.append(g);
    const tag = el('button', {
      type: 'button',
      class: `tag ${l.kind} ${l.label ? '' : 'bare'}`,
      'data-link': l.id,
      text: l.label,
      'aria-label': l.label || LINK_KINDS[l.kind],
      title: `${LINK_KINDS[l.kind]} (กดเพื่อแก้)`,
    });
    tag.style.left = `${mid.x}px`;
    tag.style.top = `${mid.y}px`;
    tagLayer.append(tag);
  }
  pinHeads(tied);
  if (gesture?.type === 'thread') {
    const a = pinOf(gesture.id);
    if (a) yarnLayer.append(svg('path', { class: 'pending', d: curve(a, gesture.to).d }));
  }
}

// ---------------------------------------------------------------- แฟ้มของฉัน และคลัง prop ของ GM

const cardIdOf = (propId, target) => (target === 'shared' ? `s_k_${propId}` : `k_${propId}`);
let drawer = null; // 'mine' | 'pool'
let traySig = '';

function renderTray() {
  const open = drawer === 'mine' && board !== 'shared' ? null : drawer;
  const own = store.items('mine').sort((a, b) => b.t - a.t);
  const props = store.items('pool').sort((a, b) => b.t - a.t);
  $('tray').hidden = peeking();
  $('tab-mine').hidden = board !== 'shared';
  $('tray-count').textContent = own.length;
  $('pool-count').textContent = props.length;
  $('tray').classList.toggle('open', !!open);
  for (const name of ['mine', 'pool']) $(`tab-${name}`).setAttribute('aria-expanded', open === name);
  if (!open || peeking()) return;

  const shared = store.all('shared');
  const rows = (open === 'mine' ? own : props).map((e) => {
    const src = e.type === 'theory' ? null : resolveImage(e.img, scheduleRender);
    let state = '';
    if (open === 'pool') state = alive(store.get(board, cardIdOf(e.id, board))) ? 'same' : '';
    else {
      const copy = shared[sharedIdOf(e.id, shared)];
      if (alive(copy)) state = fingerprintOf(copy) === fingerprintOf(e) ? 'same' : 'differs';
    }
    return { e, src, state };
  });
  const players = store.players();
  const sig = JSON.stringify([open, board, players, rows.map((r) => [r.e.id, r.e.t, !!r.src, r.state])]);
  if (sig === traySig) return;
  traySig = sig;
  $('tray-list').replaceChildren(...(open === 'mine' ? mineRows(rows) : poolRows(rows, players)));
}

function slip({ e, src }, data, note, ...buttons) {
  return el(
    'li',
    { class: `slip ${e.type} paper-${e.paper}`, ...data },
    src ? el('img', { src, alt: '', draggable: 'false', referrerpolicy: 'no-referrer' }) : el('i', { class: 'mark', text: e.type === 'theory' ? '?' : '!' }),
    el('div', {}, el('strong', { text: e.title }), el('small', { text: note })),
    buttons,
  );
}

function mineRows(rows) {
  if (!rows.length) return [el('li', { class: 'none', text: 'ยังไม่มีอะไร จดหลักฐานหรือสมมติฐานไว้ที่ “กระดานของฉัน” แล้วลากจากตรงนี้ขึ้นกระดานรวม' })];
  return rows.map((r) =>
    slip(
      r,
      { 'data-mine': r.e.id },
      r.state === 'same' ? 'อยู่บนกระดานรวมแล้ว' : r.state ? 'ฉบับบนกระดานรวมต่างออกไป' : r.e.type === 'theory' ? 'สมมติฐาน' : 'หลักฐาน',
      el('button', { type: 'button', text: r.state === 'same' ? 'ไปดู' : 'ปัก', onclick: () => (r.state === 'same' ? jump(sharedIdOf(r.e.id)) : share(r.e.id)) }),
    ),
  );
}

function poolRows(rows, players) {
  const ids = env.isGM ? [...new Set(['', ...Object.keys(players), ...rows.map((r) => r.e.to)])] : ['', env.pid];
  const heading = (id) => (!id ? 'ส่วนรวม' : env.isGM ? `ส่วนตัว: ${players[id] || 'ผู้เล่น'}` : 'ส่วนตัวของคุณ');
  const out = ids.flatMap((id) => {
    const list = rows.filter((r) => r.e.to === id);
    if (!list.length) return [];
    return [
      el('li', { class: 'group', text: heading(id) }),
      ...list.map((r) =>
        slip(
          r,
          { 'data-prop': r.e.id },
          r.state ? 'อยู่บนกระดานนี้แล้ว' : 'กดเพื่อดู หรือลากไปปัก',
          env.isGM && el('button', { type: 'button', text: 'แก้', onclick: () => editProp(r.e.id) }),
          el('button', { type: 'button', text: r.state ? 'ไปดู' : 'ปัก', onclick: () => take(r.e.id, board) }),
        ),
      ),
    ];
  });
  if (!out.length) out.push(el('li', { class: 'none', text: env.isGM ? 'ยังไม่มี prop กด “+ เพิ่ม prop” หรือคลิกขวาภาพบนแผนที่ แล้วเลือก “ส่งเป็นหลักฐาน”' : 'GM ยังไม่ได้ส่งหลักฐานมาให้' }));
  if (env.isGM) out.push(el('li', { class: 'none' }, el('button', { type: 'button', text: '+ เพิ่ม prop', onclick: () => editProp() })));
  return out;
}

async function editProp(id) {
  const old = id && store.get('pool', id);
  const out = await openForm({
    type: 'evidence',
    entity: old,
    obr: env.obr,
    recipients: await recipients(env, store),
    heading: old ? 'แก้ prop ในคลัง' : 'เพิ่ม prop เข้าคลัง',
    submitLabel: old ? 'บันทึก' : 'ส่งเข้าคลัง',
    onRemove:
      old &&
      (async () => {
        if (await confirmBox(`ถอน “${old.title}” ออกจากคลัง?`, 'ถอนคืน')) store.put('pool', [{ ...old, del: true, t: stamp(old.t) }]);
      }),
  });
  if (out) store.put('pool', [{ ...out, id: id || uid(), type: 'prop', t: stamp(old?.t) }]);
}

/** หยิบ prop จากคลังไปปักเป็นหลักฐาน (คัดลอก ของในคลังยังอยู่) */
async function take(propId, target, at) {
  const p = store.get('pool', propId);
  if (!alive(p)) return null;
  const id = cardIdOf(propId, target);
  const prev = store.get(target, id);
  if (alive(prev)) {
    if (target !== board) switchBoard(target);
    if (at) toast('แผ่นนี้อยู่บนกระดานแล้ว');
    else jump(id);
    return id;
  }
  if (target === 'shared' && p.to && !(await confirmBox(`“${p.title}” เป็นของส่วนตัว ถ้าปักขึ้นกระดานรวม ทุกคนจะเห็น`, 'ปักเลย'))) return null;
  const now = stamp(prev?.t, prev?.pt);
  const spot = at || freeSpot(target, 'evidence');
  save(target, [{ id, type: 'evidence', prop: true, title: p.title, detail: p.detail, img: p.img, paper: p.paper, by: env.name, ...spot, z: now, pt: now, t: now }]);
  toast(target === 'shared' ? 'ปักขึ้นกระดานรวมแล้ว' : 'ปักลงกระดานของฉันแล้ว');
  return id;
}

function previewProp(id) {
  const p = store.get('pool', id);
  if (!alive(p)) return;
  openDetail(p, {
    src: resolveImage(p.img),
    connections: [],
    actions: [
      { label: 'ปักลงกระดานของฉัน', run: () => take(id, 'mine') },
      { label: 'ปักขึ้นกระดานรวม', class: 'primary', run: () => take(id, 'shared') },
    ],
  });
}

for (const name of ['mine', 'pool']) {
  $(`tab-${name}`).addEventListener('click', () => {
    drawer = drawer === name ? null : name;
    renderTray();
  });
}

$('tray-list').addEventListener('pointerdown', (ev) => {
  const node = ev.target.closest('.slip');
  if (!node || ev.target.closest('button') || ev.button > 0) return;
  ev.preventDefault();
  const start = { x: ev.clientX, y: ev.clientY };
  const propId = node.dataset.prop;
  const e = propId ? store.get('pool', propId) : store.get('mine', node.dataset.mine);
  const type = propId ? 'evidence' : e.type;
  const target = propId ? board : 'shared';
  const put = (at) => (propId ? take(propId, target, at) : share(e.id, at));
  let ghost = null;
  let theory = null;

  const move = (m) => {
    if (!ghost && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
    if (!ghost) {
      ghost = el('div', { class: `ghost slip ${type} paper-${e.paper}` }, el('strong', { text: e.title }));
      document.body.append(ghost);
    }
    ghost.style.left = `${m.clientX}px`;
    ghost.style.top = `${m.clientY}px`;
    theory = type === 'evidence' ? theoryAt(m.clientX, m.clientY) : null;
    markDrop(theory);
  };

  const up = async (m) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    markDrop(null);
    if (!ghost) {
      if (propId && m.type !== 'pointercancel') previewProp(propId);
      return;
    }
    ghost.remove();
    const under = document.elementFromPoint(m.clientX, m.clientY);
    if (m.type === 'pointercancel' || !under?.closest('#viewport')) return;
    if (theory) {
      // วางหลักฐานไว้ข้างสมมติฐาน จะได้ไม่บังกัน
      const t = store.get(target, theory);
      const count = attachedEvidence(theory, target).length;
      const linkTo = theory;
      const id = await put({ x: t.x + WIDTH.theory + 50, y: t.y + count * 70 });
      if (id) createLink(id, linkTo, target);
    } else {
      const p = toWorld(m.clientX, m.clientY);
      put({ x: p.x - WIDTH[type] / 2, y: p.y - 20 });
    }
  };

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});

// ---------------------------------------------------------------- มุมมอง

const clampK = (k) => Math.min(2.2, Math.max(0.25, k));

function applyView() {
  const v = views[board];
  world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
  viewport.style.backgroundPosition = `${v.x}px ${v.y}px`;
  viewport.style.backgroundSize = `${(board === 'shared' ? 512 : 256) * v.k}px`;
  try {
    localStorage.setItem(`odb1:view:${env.room}:${board}`, JSON.stringify(v));
  } catch {
    /* ไม่จำมุมมองก็ได้ */
  }
}

function loadView() {
  if (views[board]) return applyView();
  try {
    const v = JSON.parse(localStorage.getItem(`odb1:view:${env.room}:${board}`));
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.k)) views[board] = { x: v.x, y: v.y, k: clampK(v.k) };
  } catch {
    /* ใช้ค่าเริ่มต้น */
  }
  if (views[board]) return applyView();
  views[board] = { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 - 160, k: 1 };
  applyView();
  if (store.items(board).length) fit();
}

function toWorld(clientX, clientY) {
  const r = viewport.getBoundingClientRect();
  const v = views[board];
  return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
}

function zoomAt(clientX, clientY, factor) {
  const r = viewport.getBoundingClientRect();
  const v = views[board];
  const k = clampK(v.k * factor);
  const cx = clientX - r.left;
  const cy = clientY - r.top;
  v.x = cx - ((cx - v.x) * k) / v.k;
  v.y = cy - ((cy - v.y) * k) / v.k;
  v.k = k;
  applyView();
}

function fit() {
  const nodes = [...cards.values()].map((c) => c.node);
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  if (!nodes.length) {
    views[board] = { x: w / 2, y: h / 2 - 160, k: 1 };
    return applyView();
  }
  const box = nodes.reduce(
    (b, n) => {
      const x = parseFloat(n.style.left);
      const y = parseFloat(n.style.top);
      return [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + n.offsetWidth), Math.max(b[3], y + n.offsetHeight)];
    },
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const k = clampK(Math.min(1, (w - 80) / (box[2] - box[0]), (h - 100) / (box[3] - box[1])));
  views[board] = { k, x: (w - (box[0] + box[2]) * k) / 2, y: (h - (box[1] + box[3]) * k) / 2 };
  applyView();
}

function jump(id) {
  const card = cards.get(id);
  if (!card) return;
  const v = views[board];
  const n = card.node;
  v.x = viewport.clientWidth / 2 - (parseFloat(n.style.left) + n.offsetWidth / 2) * v.k;
  v.y = viewport.clientHeight / 2 - (parseFloat(n.style.top) + n.offsetHeight / 2) * v.k;
  applyView();
  select(id);
  n.classList.add('flash');
  setTimeout(() => n.classList.remove('flash'), 1200);
}

/** หาที่ว่างใกล้กลางจอ เพื่อไม่ให้แผ่นใหม่ทับของเดิม */
function freeSpot(name, type) {
  const v = views[name];
  const r = viewport.getBoundingClientRect();
  const center = v ? { x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k } : { x: 0, y: 160 };
  const w = WIDTH[type];
  const items = store.items(name);
  const free = (p) => items.every((e) => p.x + w + 16 < e.x || p.x > e.x + WIDTH[e.type] + 16 || p.y + 300 < e.y || p.y > e.y + 300);
  for (let ring = 0; ring < 9; ring++) {
    for (let i = 0; i < Math.max(1, ring * 6); i++) {
      const a = (i / Math.max(1, ring * 6)) * Math.PI * 2;
      const p = { x: center.x - w / 2 + Math.cos(a) * ring * 150, y: center.y - 150 + Math.sin(a) * ring * 120 };
      if (free(p)) return p;
    }
  }
  return { x: center.x - w / 2 + Math.random() * 120 - 60, y: center.y - 150 + Math.random() * 120 - 60 };
}

// ---------------------------------------------------------------- ลาก เลื่อน ซูม

const pointers = new Map();
let lastTap = { id: null, at: 0 };

const elementsAt = (x, y) => document.elementsFromPoint(x, y);
const cardAt = (x, y, except) =>
  elementsAt(x, y)
    .map((n) => n.closest('#cards .card'))
    .find((n) => n && n.dataset.id !== except)?.dataset.id;
const theoryAt = (x, y, except) =>
  elementsAt(x, y)
    .map((n) => n.closest('#cards .card.theory'))
    .find((n) => n && n.dataset.id !== except)?.dataset.id || null;

function markDrop(id) {
  cardLayer.querySelectorAll('.drop').forEach((n) => n.classList.remove('drop'));
  if (id) cards.get(id)?.node.classList.add('drop');
}

function select(id) {
  selected = id;
  for (const [key, card] of cards) card.node.classList.toggle('selected', key === id);
}

function setLinkMode(on, from = null) {
  linkMode = on;
  linkFrom = from;
  $('link-mode').setAttribute('aria-pressed', on);
  viewport.classList.toggle('linking', on);
  $('hint').hidden = !on;
  $('hint').textContent = from ? 'กดอีกแผ่นเพื่อผูกด้าย (กด Esc เพื่อยกเลิก)' : 'กดแผ่นแรกที่จะผูกด้าย (กด Esc เพื่อยกเลิก)';
  for (const [key, card] of cards) card.node.classList.toggle('link-source', key === from);
}

function pickForLink(id) {
  if (!linkFrom) return setLinkMode(true, id);
  if (linkFrom !== id) createLink(linkFrom, id);
  setLinkMode(false);
}

function openCard(id) {
  const name = board;
  const e = store.get(name, id);
  if (!alive(e)) return;
  select(id);
  const data = store.all(name);
  const connections = store
    .links(name)
    .filter((l) => l.a === id || l.b === id)
    .map((l) => ({ linkId: l.id, kind: l.kind, id: l.a === id ? l.b : l.a, title: data[l.a === id ? l.b : l.a].title }));
  openDetail(e, {
    src: e.type === 'evidence' ? resolveImage(e.img) : null,
    connections,
    onJump: jump,
    onCut: (linkIdToCut) => cutLink(linkIdToCut, name),
    actions: peeking() ? [] : [
      { label: 'ลบ', class: 'danger', run: () => remove(id) },
      { label: 'แก้ไข', run: () => editEntity(id) },
      name === 'shared'
        ? { label: 'คัดลอกไปกระดานของฉัน', class: 'primary', run: () => copyToMine(id) }
        : { label: 'ปักขึ้นกระดานรวม', class: 'primary', run: () => share(id) },
    ],
  });
}

viewport.addEventListener('pointerdown', (ev) => {
  if (ev.button === 2) return;
  if (ev.target.closest('.tools, .tag, .yarn-hit')) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  viewport.setPointerCapture(ev.pointerId);

  if (pointers.size === 2) {
    cancelGesture();
    const [a, b] = [...pointers.values()];
    gesture = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) };
    return;
  }
  const cardNode = ev.target.closest('.card');
  const start = { x: ev.clientX, y: ev.clientY };
  const id = cardNode?.dataset.id;
  if (cardNode && ev.target.closest('.pin')) {
    ev.preventDefault();
    gesture = { type: 'thread', id, start, to: toWorld(ev.clientX, ev.clientY), moved: false };
  } else if (cardNode) {
    gesture = { type: 'press', id, start, chip: ev.target.closest('[data-open]')?.dataset.open };
  } else {
    gesture = { type: 'pan', start, origin: { x: views[board].x, y: views[board].y }, moved: false };
  }
});

viewport.addEventListener('pointermove', (ev) => {
  if (!pointers.has(ev.pointerId)) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (!gesture) return;
  const dx = gesture.start ? ev.clientX - gesture.start.x : 0;
  const dy = gesture.start ? ev.clientY - gesture.start.y : 0;
  const far = Math.hypot(dx, dy) > 5;

  if (gesture.type === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / (gesture.dist || dist));
    gesture.dist = dist;
  } else if (gesture.type === 'pan') {
    if (!far && !gesture.moved) return;
    gesture.moved = true;
    viewport.classList.add('panning');
    views[board].x = gesture.origin.x + dx;
    views[board].y = gesture.origin.y + dy;
    applyView();
  } else if (gesture.type === 'thread') {
    gesture.moved ||= far;
    gesture.to = toWorld(ev.clientX, ev.clientY);
    markDrop(cardAt(ev.clientX, ev.clientY, gesture.id));
    drawYarn();
  } else if (gesture.type === 'press' && far && !peeking()) {
    const e = store.get(board, gesture.id);
    const card = cards.get(gesture.id);
    if (!alive(e) || !card) return;
    gesture = { ...gesture, type: 'drag', origin: { x: e.x, y: e.y }, pos: { x: e.x, y: e.y }, kind: e.type, sent: 0 };
    card.node.classList.add('lifted');
    card.node.style.zIndex = 90000;
  }

  if (gesture.type === 'drag') {
    const card = cards.get(gesture.id);
    if (!card) return;
    const k = views[board].k;
    gesture.pos = { x: gesture.origin.x + dx / k, y: gesture.origin.y + dy / k };
    card.node.style.left = `${gesture.pos.x}px`;
    card.node.style.top = `${gesture.pos.y}px`;

    const overTab = board === 'mine' && elementsAt(ev.clientX, ev.clientY).some((n) => n.closest('.tab[data-board="shared"]'));
    gesture.overTab = overTab;
    document.querySelector('.tab[data-board="shared"]').classList.toggle('drop', overTab);
    gesture.theory = gesture.kind === 'evidence' && !overTab ? theoryAt(ev.clientX, ev.clientY, gesture.id) : null;
    markDrop(gesture.theory);
    drawYarn();

    if (board === 'shared' && Date.now() - gesture.sent > 90) {
      gesture.sent = Date.now();
      sync.move({ id: gesture.id, x: gesture.pos.x, y: gesture.pos.y, name: env.name, color: env.color });
    }
  }
});

function endGestureVisuals() {
  markDrop(null);
  viewport.classList.remove('panning');
  document.querySelector('.tab[data-board="shared"]').classList.remove('drop');
}

function cancelGesture() {
  gesture = null;
  endGestureVisuals();
  render();
}

viewport.addEventListener('pointerup', (ev) => {
  if (!pointers.delete(ev.pointerId)) return;
  const g = gesture;
  if (!g) return;
  if (g.type === 'pinch') {
    if (pointers.size < 2) gesture = null;
    return;
  }
  gesture = null;
  endGestureVisuals();

  if (g.type === 'pan') {
    if (!g.moved) {
      select(null);
      if (linkMode) setLinkMode(false);
    }
  } else if (g.type === 'thread') {
    const target = cardAt(ev.clientX, ev.clientY, g.id);
    if (target) createLink(g.id, target);
    else if (!g.moved) pickForLink(g.id);
    drawYarn();
  } else if (g.type === 'press') {
    if (linkMode) return pickForLink(g.id);
    if (g.chip) return openCard(g.chip);
    const now = Date.now();
    const twice = lastTap.id === g.id && now - lastTap.at < 380;
    lastTap = { id: g.id, at: now };
    select(g.id);
    if (twice) openCard(g.id);
  } else if (g.type === 'drag') {
    const e = store.get(board, g.id);
    if (!alive(e)) return render();
    const back = () => {
      if (board === 'shared') sync.move({ id: g.id, x: e.x, y: e.y, name: env.name, color: env.color });
      render();
    };
    if (g.overTab) {
      back();
      share(g.id);
    } else if (g.theory) {
      back();
      createLink(g.id, g.theory);
    } else {
      const top = stamp(e.pt);
      save(board, [{ ...e, ...g.pos, z: top, pt: top }]);
      select(g.id);
    }
  }
});

viewport.addEventListener('pointercancel', (ev) => {
  pointers.delete(ev.pointerId);
  cancelGesture();
});

viewport.addEventListener('click', (ev) => {
  const linkNode = ev.target.closest('[data-link]');
  if (linkNode) return !peeking() && editLink(linkNode.dataset.link);
  const act = ev.target.closest('[data-act]');
  if (!act) return;
  const id = act.closest('.card').dataset.id;
  if (act.dataset.act === 'open') openCard(id);
  else setLinkMode(true, id);
});

viewport.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0013)));
  },
  { passive: false },
);

document.addEventListener('keydown', (ev) => {
  if (document.querySelector('dialog[open]')) return;
  if (ev.key === 'Escape' && linkMode) return setLinkMode(false);
  const id = document.activeElement?.closest?.('#cards .card')?.dataset.id;
  if (!id || ev.target.closest('button')) return;
  const e = store.get(board, id);
  const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[ev.key];
  if (ev.key === 'Enter') {
    ev.preventDefault();
    if (linkMode) pickForLink(id);
    else openCard(id);
  } else if (peeking()) return;
  else if (ev.key === 'Delete') remove(id);
  else if (step) {
    ev.preventDefault();
    save(board, [{ ...e, x: e.x + step[0], y: e.y + step[1], pt: stamp(e.pt) }]);
  }
});

// ---------------------------------------------------------------- เพื่อนกำลังลาก

const badges = new Map();
function remoteMove(m) {
  if (board !== 'shared' || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
  if (gesture?.type === 'drag' && gesture.id === m.id) return;
  const card = cards.get(m.id);
  if (!card) return;
  card.node.style.left = `${m.x}px`;
  card.node.style.top = `${m.y}px`;
  let b = badges.get(m.id);
  if (!b) {
    b = { node: el('span', { class: 'who' }) };
    badges.set(m.id, b);
    tagLayer.append(b.node);
  }
  b.node.textContent = String(m.name || '').slice(0, 40);
  b.node.style.background = /^#[0-9a-f]{3,8}$/i.test(m.color) ? m.color : '#444';
  b.node.style.left = `${m.x + card.node.offsetWidth / 2}px`;
  b.node.style.top = `${m.y - 22}px`;
  clearTimeout(b.timer);
  b.timer = setTimeout(() => {
    b.node.remove();
    badges.delete(m.id);
  }, 900);
  drawYarn();
}

// ---------------------------------------------------------------- สำรองข้อมูล

async function makeBackup() {
  const out = { app: 'detective-board', v: 1, images: {} };
  for (const name of env.isGM ? [...BOARDS, 'pool'] : BOARDS) {
    out[name] = Object.values(store.all(name)).filter((e) => !e.del);
    for (const e of out[name]) {
      if (!e.img?.startsWith('local:')) continue;
      const data = await getImage(e.img.slice(6));
      if (data) out.images[e.img.slice(6)] = data;
    }
  }
  return out;
}

async function restore(backup) {
  if (backup?.app !== 'detective-board') throw new Error('bad file');
  for (const data of Object.values(backup.images || {})) {
    if (typeof data === 'string' && data.startsWith('data:image/')) await saveImage(data);
  }
  let count = 0;
  for (const name of env.isGM ? [...BOARDS, 'pool'] : BOARDS) {
    const now = store.all(name);
    const list = (backup[name] || [])
      .map(sanitize)
      .filter(Boolean)
      .filter((e) => !alive(now[e.id]) || e.t > now[e.id].t)
      .map((e) => ({ ...e, del: false, t: stamp(now[e.id]?.t), pt: stamp(now[e.id]?.pt) }));
    count += save(name, list).length;
  }
  return count;
}

// ---------------------------------------------------------------- แถบเครื่องมือ

function switchBoard(name) {
  board = name;
  gesture = null;
  selected = null;
  setLinkMode(false);
  document.body.dataset.board = peeking() ? 'mine' : name;
  document.body.toggleAttribute('data-peek', peeking());
  $('peek').value = peeking() ? name : '';
  for (const tab of document.querySelectorAll('.tab')) tab.setAttribute('aria-selected', tab.dataset.board === name);
  for (const card of cards.values()) card.node.remove();
  cards.clear();
  badges.forEach((b) => b.node.remove());
  badges.clear();
  render();
  loadView();
}

function renderPlayers() {
  if (!env.isGM) return;
  const options = Object.entries(store.players()).map(([id, name]) => new Option(`กระดานของ ${name}`, `p-${id}`));
  $('peek').replaceChildren(new Option(options.length ? 'ดูกระดานผู้เล่น…' : 'รอกระดานผู้เล่น…', ''), ...options);
  $('peek').value = peeking() ? board : '';
  $('peek').hidden = false;
}
$('peek').addEventListener('change', (ev) => ev.target.value && switchBoard(ev.target.value));
renderPlayers();

for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => switchBoard(tab.dataset.board));
$('add-evidence').addEventListener('click', () => addEntity('evidence'));
$('add-theory').addEventListener('click', () => addEntity('theory'));
$('link-mode').addEventListener('click', () => setLinkMode(!linkMode));
$('fit').addEventListener('click', fit);
$('zoom-in').addEventListener('click', () => zoomCenter(1.25));
$('zoom-out').addEventListener('click', () => zoomCenter(0.8));
function zoomCenter(f) {
  const r = viewport.getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, f);
}
$('backup').addEventListener('click', () => openBackup({ makeBackup, restore }));
$('close').addEventListener('click', () => env.obr.modal.close(MODAL_ID));
$('close').hidden = !env.obr;
$('demo').hidden = !!env.obr;

store.onError = toast;
store.onChange((name) => {
  if (name === 'players') renderPlayers();
  scheduleRender();
});
if (env.isGM) $('tab-pool').firstChild.textContent = 'คลัง prop ';
onImageSaved(scheduleRender);
window.addEventListener('resize', scheduleRender);

// บอกหน้าพื้นหลังว่ากระดานเปิดอยู่ จะได้ไม่ขึ้นป้ายแจ้งเตือน
const heartbeat = () => {
  try {
    localStorage.setItem('odb1:open', Date.now());
  } catch {
    /* ไม่เป็นไร */
  }
};
heartbeat();
setInterval(heartbeat, 2000);
window.addEventListener('pagehide', () => localStorage.removeItem('odb1:open'));

if (env.obr) {
  env.obr.action.setBadgeText(undefined);
  env.obr.player.onChange((p) => {
    env.name = p.name;
    env.color = p.color;
  });
}

await document.fonts.ready;
switchBoard('shared');
sync.hello();
if (env.isGM) sync.peek();
setTimeout(() => {
  if (board !== 'shared' || gesture || !cards.size) return;
  const r = viewport.getBoundingClientRect();
  const visible = [...cards.values()].some(({ node }) => {
    const c = node.getBoundingClientRect();
    return c.right > r.left && c.left < r.right && c.bottom > r.top && c.top < r.bottom;
  });
  if (!visible) fit();
}, 2000);
