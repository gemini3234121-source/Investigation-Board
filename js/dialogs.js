// หน้าต่างต่าง ๆ: เพิ่ม/แก้ไข, เปิดดู, แก้เส้นด้าย, สำรองข้อมูล (ใช้ <dialog> เพราะ confirm() ใช้ใน iframe ไม่ได้)
import { el, content, sheet, paperClass } from './cards.js';
import { compress, saveImage, getImage } from './images.js';
import { MAX_TITLE, MAX_DETAIL, PAPERS, LINK_KINDS, isImageRef } from './model.js';

const PAPER_NAMES = { aged: 'กระดาษเก่า', lined: 'สมุดฉีก', kraft: 'กระดาษคราฟท์', news: 'หนังสือพิมพ์' };

export function toast(message, action) {
  const box = el('div', { class: 'toast', role: 'status' }, el('span', { text: message }));
  if (action) {
    box.append(
      el('button', {
        type: 'button',
        text: action.label,
        onclick: () => {
          action.run();
          box.remove();
        },
      }),
    );
  }
  // ถ้ามีหน้าต่างเปิดอยู่ ข้อความต้องอยู่ในหน้าต่างนั้นจึงจะมองเห็น
  const host = document.querySelector('dialog[open]:last-of-type') || document.getElementById('toasts');
  host.append(box);
  setTimeout(() => box.remove(), action ? 7000 : 3200);
}

function dialog(className, label, { backdropCloses = true } = {}) {
  const node = el('dialog', { class: className, 'aria-label': label });
  document.body.append(node);
  node.addEventListener('close', () => node.remove());
  if (backdropCloses) {
    node.addEventListener('pointerdown', (ev) => ev.target === node && node.close());
  }
  return node;
}

export function confirmBox(message, yes = 'ตกลง', no = 'ยกเลิก') {
  return new Promise((resolve) => {
    const d = dialog('confirm', message, { backdropCloses: false });
    let answer = false;
    d.append(
      el('p', { text: message }),
      el(
        'div',
        { class: 'row' },
        el('button', { type: 'button', text: no, onclick: () => d.close() }),
        el('button', {
          type: 'button',
          class: 'primary',
          text: yes,
          onclick: () => {
            answer = true;
            d.close();
          },
        }),
      ),
    );
    d.addEventListener('close', () => resolve(answer));
    d.showModal();
  });
}

/** คืน { title, detail, img, paper } หรือ null ถ้ายกเลิก */
export function openForm({ type, entity, obr, heading, submitLabel, recipients, onRemove }) {
  const isEvidence = type === 'evidence';
  const noun = isEvidence ? 'หลักฐาน' : 'สมมติฐาน';
  const value = {
    img: entity?.img || '',
    paper: entity?.paper || PAPERS[Math.floor(Math.random() * PAPERS.length)],
  };

  heading ||= `${entity ? 'แก้ไข' : 'เพิ่ม'}${noun}`;
  if (recipients && entity?.to && !recipients.some(([v]) => v === entity.to)) recipients.push([entity.to, 'ส่วนตัว: ผู้เล่นที่ไม่อยู่ในห้อง']);

  return new Promise((resolve) => {
    const d = dialog('form', heading, { backdropCloses: false });
    let result = null;
    let busy = 0;

    const title = el('input', { name: 'title', maxlength: MAX_TITLE, autocomplete: 'off', placeholder: isEvidence ? 'เช่น จดหมายเปื้อนเลือด' : 'เช่น คนสวนคือคนร้าย' });
    title.value = entity?.title || '';
    const detail = el('textarea', { name: 'detail', maxlength: MAX_DETAIL, rows: isEvidence ? 5 : 7, placeholder: isEvidence ? 'พบที่ไหน เมื่อไร มีอะไรผิดสังเกต' : 'ทำไมถึงคิดแบบนั้น' });
    detail.value = entity?.detail || '';
    const count = el('span', { class: 'count' });
    const updateCount = () => (count.textContent = `${detail.value.length}/${MAX_DETAIL}`);
    detail.addEventListener('input', updateCount);
    updateCount();

    const save = el('button', { type: 'submit', class: 'primary', text: submitLabel || (entity ? 'บันทึก' : 'ปักขึ้นกระดาน') });
    const to = recipients && el('select', {}, recipients.map(([value, text]) => el('option', { value, text })));
    if (to) to.value = entity?.to || '';

    // ---------- ภาพ ----------
    const preview = el('div', { class: 'preview' });
    const url = el('input', { type: 'url', placeholder: 'หรือวางลิงก์รูป https://…', 'aria-label': 'ลิงก์รูปภาพ' });
    if (/^https:/i.test(value.img)) url.value = value.img;

    async function showPreview() {
      preview.replaceChildren();
      if (!value.img) {
        preview.append(el('p', { text: 'ลากรูปมาวางตรงนี้ หรือกด Ctrl+V' }));
        return;
      }
      const src = value.img.startsWith('local:') ? await getImage(value.img.slice(6)) : value.img;
      preview.replaceChildren(
        src
          ? el('img', { src, alt: 'ตัวอย่างภาพ', referrerpolicy: 'no-referrer', onerror: (ev) => ev.target.replaceWith(el('p', { text: 'โหลดภาพจากลิงก์นี้ไม่ได้ ลองใช้ลิงก์ที่ลงท้ายด้วย .png หรือ .jpg' })) })
          : el('p', { text: 'ยังไม่ได้รับภาพนี้จากเพื่อนในห้อง' }),
        el('button', {
          type: 'button',
          class: 'remove',
          text: 'เอาภาพออก',
          onclick: () => {
            value.img = '';
            url.value = '';
            showPreview();
          },
        }),
      );
    }

    async function takeFile(file) {
      if (!file) return;
      busy++;
      save.disabled = true;
      preview.replaceChildren(el('p', { text: 'กำลังย่อภาพ…' }));
      try {
        value.img = `local:${await saveImage(await compress(file))}`;
        url.value = '';
      } catch (err) {
        toast(err.message?.startsWith('ไฟล์') ? err.message : 'อ่านภาพนี้ไม่ได้ ลองไฟล์ .png หรือ .jpg');
      }
      busy--;
      save.disabled = busy > 0;
      showPreview();
    }

    const file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => takeFile(file.files[0]) });
    url.addEventListener('input', () => {
      const v = url.value.trim();
      if (isImageRef(v)) value.img = v;
      else if (/^https:/i.test(value.img)) value.img = '';
      showPreview();
    });

    const picture = el(
      'fieldset',
      { class: 'picture' },
      el('legend', { text: 'ภาพ (ไม่ใส่ก็ได้)' }),
      preview,
      el(
        'div',
        { class: 'row' },
        el('button', { type: 'button', text: 'เลือกไฟล์จากเครื่อง', onclick: () => file.click() }),
        obr &&
          el('button', {
            type: 'button',
            text: 'จากคลัง Owlbear',
            onclick: async () => {
              try {
                const [picked] = await obr.assets.downloadImages(false, undefined, recipients ? 'PROP' : undefined);
                if (!picked) return;
                value.img = picked.image.url;
                url.value = value.img;
                if (!title.value) title.value = picked.name.slice(0, MAX_TITLE);
                showPreview();
              } catch {
                toast('เปิดคลังภาพของ Owlbear ไม่ได้ ใช้การเลือกไฟล์จากเครื่องแทน');
              }
            },
          }),
      ),
      url,
      file,
    );

    // ---------- ชนิดกระดาษ ----------
    const papers = el(
      'fieldset',
      { class: 'papers' },
      el('legend', { text: 'ชนิดกระดาษ' }),
      PAPERS.map((p) => {
        const radio = el('input', { type: 'radio', name: 'paper', value: p, checked: p === value.paper, onchange: () => (value.paper = p) });
        return el('label', { class: `swatch paper-${p}` }, radio, el('span', { text: PAPER_NAMES[p] }));
      }),
    );

    const form = el(
      'form',
      {},
      el('h2', { text: heading }),
      to && el('label', { class: 'field' }, el('span', { text: 'ให้ใคร' }), to),
      el('label', { class: 'field' }, el('span', { text: isEvidence ? 'ชื่อหลักฐาน' : 'สมมติฐานว่า' }), title),
      isEvidence && picture,
      isEvidence && papers,
      el('label', { class: 'field' }, el('span', {}, 'รายละเอียด ', count), detail),
      el(
        'div',
        { class: 'row end' },
        onRemove && el('button', { type: 'button', class: 'danger', text: 'ถอนคืน', onclick: () => { d.close(); onRemove(); } }),
        el('button', { type: 'button', text: 'ยกเลิก', onclick: () => d.close() }),
        save,
      ),
    );

    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (busy) return;
      if (!title.value.trim()) {
        toast(`ใส่ชื่อ${noun}ก่อน`);
        title.focus();
        return;
      }
      result = { title: title.value.trim(), detail: detail.value.trim(), img: value.img, paper: value.paper, ...(to && { to: to.value }) };
      d.close();
    });
    form.addEventListener('keydown', (ev) => ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && form.requestSubmit());

    if (isEvidence) {
      d.addEventListener('dragover', (ev) => ev.preventDefault());
      d.addEventListener('drop', (ev) => {
        ev.preventDefault();
        takeFile(ev.dataTransfer.files[0]);
      });
      d.addEventListener('paste', (ev) => {
        const item = [...ev.clipboardData.files][0];
        if (item) {
          ev.preventDefault();
          takeFile(item);
        }
      });
      showPreview();
    }

    d.append(form);
    d.addEventListener('close', () => resolve(result));
    d.showModal();
    title.focus();
  });
}

/** เปิดดูแผ่นกระดาษแบบเต็ม พร้อมรายการที่เชื่อมอยู่ */
export function openDetail(e, { src, connections, actions, onJump, onCut }) {
  const d = dialog('detail-view', e.title);
  const paper = el('article', { class: `card large ${paperClass(e, src)}` }, sheet(e, content(e, { src, full: true })));
  const list =
    connections.length > 0 &&
    el(
      'section',
      { class: 'connections' },
      el('h4', { text: e.type === 'theory' ? 'หลักฐานและสิ่งที่เชื่อมอยู่' : 'เชื่อมอยู่กับ' }),
      connections.map((c) =>
        el(
          'div',
          { class: `connection ${c.kind}` },
          el('button', {
            type: 'button',
            class: 'jump',
            text: `${LINK_KINDS[c.kind]}: ${c.title}`,
            onclick: () => {
              d.close();
              onJump(c.id);
            },
          }),
          el('button', {
            type: 'button',
            text: 'ตัดด้าย',
            onclick: (ev) => {
              onCut(c.linkId);
              ev.target.parentElement.remove();
            },
          }),
        ),
      ),
    );
  d.append(
    el('div', { class: 'scroll' }, paper, list),
    el(
      'div',
      { class: 'row end' },
      actions.map((a) =>
        el('button', {
          type: 'button',
          class: a.class,
          text: a.label,
          onclick: () => {
            d.close();
            a.run();
          },
        }),
      ),
      el('button', { type: 'button', text: 'ปิด', onclick: () => d.close() }),
    ),
  );
  d.showModal();
}

export function openLinkEditor(link, names, { onSave, onDelete }) {
  const d = dialog('link-editor', 'แก้เส้นด้าย');
  let kind = link.kind;
  const label = el('input', { maxlength: 40, placeholder: 'เช่น อยู่ในคืนเดียวกัน', autocomplete: 'off' });
  label.value = link.label;
  const form = el(
    'form',
    {},
    el('p', { class: 'names', text: `${names[0]}  ↔  ${names[1]}` }),
    el(
      'fieldset',
      { class: 'kinds' },
      el('legend', { text: 'ความสัมพันธ์' }),
      Object.entries(LINK_KINDS).map(([k, name]) =>
        el('label', { class: k }, el('input', { type: 'radio', name: 'kind', value: k, checked: k === kind, onchange: () => (kind = k) }), el('span', { text: name })),
      ),
    ),
    el('label', { class: 'field' }, el('span', { text: 'ข้อความบนด้าย (ไม่ใส่ก็ได้)' }), label),
    el(
      'div',
      { class: 'row end' },
      el('button', {
        type: 'button',
        class: 'danger',
        text: 'ตัดด้าย',
        onclick: () => {
          d.close();
          onDelete();
        },
      }),
      el('button', { type: 'submit', class: 'primary', text: 'บันทึก' }),
    ),
  );
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    d.close();
    onSave({ kind, label: label.value.trim() });
  });
  d.append(form);
  d.showModal();
}

export function openBackup({ makeBackup, restore }) {
  const d = dialog('backup', 'สำรองข้อมูล');
  const text = el('textarea', { rows: 5, placeholder: 'วางข้อความสำรองตรงนี้เพื่อกู้คืน', 'aria-label': 'ข้อความสำรอง' });
  const file = el('input', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
    onchange: async () => file.files[0] && run(await file.files[0].text()),
  });

  async function run(json) {
    try {
      const n = await restore(JSON.parse(json));
      toast(`กู้คืนแล้ว ${n} รายการ`);
    } catch {
      toast('ข้อมูลนี้ไม่ใช่ไฟล์สำรองของกระดานสืบสวน');
    }
  }

  d.append(
    el('h2', { text: 'สำรองข้อมูล' }),
    el('p', { text: 'กระดานเก็บอยู่ในเบราว์เซอร์ของผู้เล่น ถ้าล้างข้อมูลเบราว์เซอร์จะหายไป ควรสำรองหลังจบเซสชัน ไฟล์สำรองมีทั้งกระดานรวมและกระดานส่วนตัวของคุณ' }),
    el(
      'div',
      { class: 'row' },
      el('button', {
        type: 'button',
        class: 'primary',
        text: 'ดาวน์โหลดไฟล์สำรอง',
        onclick: async () => {
          const blob = new Blob([JSON.stringify(await makeBackup())], { type: 'application/json' });
          const a = el('a', { href: URL.createObjectURL(blob), download: `detective-board-${new Date().toISOString().slice(0, 10)}.json` });
          d.append(a);
          a.click();
          a.remove();
          toast('ถ้าไม่มีไฟล์ดาวน์โหลด ให้ใช้ปุ่มคัดลอกเป็นข้อความแทน');
        },
      }),
      el('button', {
        type: 'button',
        text: 'คัดลอกเป็นข้อความ',
        onclick: async () => {
          const json = JSON.stringify(await makeBackup());
          try {
            await navigator.clipboard.writeText(json);
            toast('คัดลอกแล้ว วางเก็บไว้ในไฟล์ข้อความได้เลย');
          } catch {
            text.value = json;
            text.select();
            toast('กด Ctrl+C เพื่อคัดลอกข้อความในช่อง');
          }
        },
      }),
    ),
    el('h3', { text: 'กู้คืน' }),
    el('div', { class: 'row' }, el('button', { type: 'button', text: 'เลือกไฟล์สำรอง', onclick: () => file.click() }), el('button', { type: 'button', text: 'กู้คืนจากข้อความ', onclick: () => run(text.value) })),
    text,
    file,
    el('div', { class: 'row end' }, el('button', { type: 'button', text: 'ปิด', onclick: () => d.close() })),
  );
  d.showModal();
}
