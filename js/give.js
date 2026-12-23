// หน้าต่างเล็กตอน GM คลิกขวาภาพบนแผนที่: ตั้งชื่อ แล้วเลือกว่าจะให้ใคร
import { connect, recipients } from './env.js';
import { createStore } from './store.js';
import { uid, stamp, PAPERS, MAX_TITLE } from './model.js';
import { el } from './cards.js';

const env = await connect();
const store = createStore(env.room);
const picked = JSON.parse(localStorage.getItem('odb1:give') || '[]');
const rows = [...new Map(picked.map((p) => [p.img, p])).values()].map((p) => {
  const input = el('input', { maxlength: MAX_TITLE, 'aria-label': 'ชื่อหลักฐาน' });
  input.value = p.title.slice(0, MAX_TITLE);
  return { img: p.img, input };
});
const to = el('select', {}, (await recipients(env, store)).map(([value, text]) => el('option', { value, text })));

function send() {
  store.put(
    'pool',
    rows.map((r) => {
      // ส่งภาพเดิมให้คนเดิมซ้ำ = อัปเดตชิ้นเดิม
      const old = store.items('pool').find((e) => e.img === r.img && e.to === to.value);
      const paper = old?.paper || PAPERS[Math.floor(Math.random() * PAPERS.length)];
      return { id: old?.id || uid(), type: 'prop', title: r.input.value.trim() || 'หลักฐาน', detail: old?.detail || '', img: r.img, paper, to: to.value, t: stamp(old?.t) };
    }),
  );
  env.obr.notification.show('ส่งเข้าคลังหลักฐานแล้ว');
  env.obr.popover.close('odb1/give');
}

document.body.append(
  el('ul', {}, rows.map((r) => el('li', {}, el('img', { src: r.img, alt: '' }), r.input))),
  el('label', { class: 'field' }, el('span', { text: 'ให้ใคร' }), to),
  el('button', { type: 'button', text: 'ส่งเข้าคลัง', onclick: send }),
);
