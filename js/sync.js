// ซิงก์กระดานรวมระหว่างผู้เล่นผ่าน OBR.broadcast (ไม่ใช้ metadata ของห้องซึ่งจำกัด 16kB)
import { getImage, saveImage, hashOf } from './images.js';
import { uid } from './model.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = () => 100 + Math.random() * 800;

// แบ่งข้อความใหญ่เป็นชิ้นเล็กกว่า ~12kB (ภาษาไทยใช้ 3 byte ต่อตัว)
function split(text) {
  const size = /^[\x00-\x7f]*$/.test(text) ? 11000 : 3500;
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}

/**
 * answer = true  → หน้านี้มีหน้าที่ตอบคำขอของคนอื่นและตามเก็บรูปที่ขาด (หน้าพื้นหลัง)
 */
export function createSync({ broadcast, store, answer, onMove, onNew, onPeek, onMine, onPool, onPoolHello }) {
  const peer = uid();
  const inbox = new Map(); // ข้อความที่ยังมาไม่ครบ
  const seen = new Map(); // เวอร์ชันที่มีคนส่งแล้ว จะได้ไม่ส่งซ้ำ
  const imageBusy = new Map();
  const wanted = new Map();
  let queue = Promise.resolve();

  async function deliver(msg) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await broadcast.send(msg);
        return;
      } catch (err) {
        if (attempt === 2) console.warn('[กระดานสืบสวน] ส่งข้อมูลไม่สำเร็จ', err);
        await sleep(600);
      }
    }
  }

  function send(body, id = uid()) {
    queue = queue.then(async () => {
      const parts = split(JSON.stringify({ ...body, peer }));
      for (let i = 0; i < parts.length; i++) {
        await deliver({ id, i, n: parts.length, s: parts[i] });
        if (parts.length > 1) await sleep(50);
      }
    });
    return queue;
  }

  function sendItems(items, head = { op: 'put' }) {
    let batch = [];
    let size = 0;
    for (const item of items) {
      const len = JSON.stringify(item).length;
      if (batch.length && size + len > 3000) {
        send({ ...head, items: batch });
        batch = [];
        size = 0;
      }
      batch.push(item);
      size += len;
    }
    if (batch.length) send({ ...head, items: batch });
  }

  const hello = () => {
    const digest = {};
    for (const e of Object.values(store.all('shared'))) digest[e.id] = [e.t, e.pt || 0];
    return send({ op: 'hello', digest });
  };

  async function requestMissing() {
    if (!answer) return;
    const boards = ['shared', 'pool', ...Object.keys(store.players()).map((id) => `p-${id}`)];
    for (const e of boards.flatMap((b) => store.items(b))) {
      if (!e.img?.startsWith('local:')) continue;
      const hash = e.img.slice(6);
      if (Date.now() - (wanted.get(hash) || 0) < 15000) continue;
      if (await getImage(hash)) continue;
      wanted.set(hash, Date.now());
      send({ op: 'want', hash });
    }
  }

  async function handle(m) {
    if (m.op === 'put' && Array.isArray(m.items)) {
      for (const e of m.items) seen.set(e.id, [e.t, e.pt || 0]);
      const before = store.all('shared');
      const changed = store.put('shared', m.items);
      const added = changed.filter((e) => !e.del && e.type !== 'link' && (!before[e.id] || before[e.id].del));
      if (added.length) onNew?.(added);
      requestMissing();
    } else if (m.op === 'hello' && m.digest) {
      if (!answer) return;
      const mine = store.all('shared');
      const need = Object.entries(m.digest)
        .filter(([id, [t, pt]]) => !mine[id] || t > mine[id].t || pt > (mine[id].pt || 0))
        .map(([id]) => id);
      if (need.length) send({ op: 'pull', ids: need, to: m.peer });
      for (const id of Object.keys(mine)) seen.delete(id);
      await sleep(jitter());
      const newer = (e, v) => !v || e.t > v[0] || (e.pt || 0) > v[1];
      sendItems(Object.values(store.all('shared')).filter((e) => newer(e, m.digest[e.id]) && newer(e, seen.get(e.id))));
      requestMissing();
    } else if (m.op === 'pull' && m.to === peer && Array.isArray(m.ids)) {
      const mine = store.all('shared');
      sendItems(m.ids.map((id) => mine[id]).filter(Boolean));
    } else if (m.op === 'pool' && Array.isArray(m.items)) {
      onPool?.(m.items.filter(Boolean));
      requestMissing();
    } else if (m.op === 'pool-hello') {
      onPoolHello?.(m);
    } else if (m.op === 'peek') {
      onPeek?.();
    } else if (m.op === 'mine' && Array.isArray(m.items)) {
      onMine?.(m);
    } else if (m.op === 'want' && answer) {
      const data = await getImage(m.hash);
      if (!data) return;
      const asked = Date.now();
      await sleep(jitter());
      const busy = imageBusy.get(m.hash) || 0;
      if (busy >= asked || asked - busy < 4000) return; // มีคนอื่นส่งอยู่แล้ว
      imageBusy.set(m.hash, Date.now());
      send({ op: 'img', hash: m.hash, data }, `img-${m.hash}`);
    } else if (m.op === 'img' && typeof m.data === 'string' && m.data.startsWith('data:image/')) {
      if ((await hashOf(m.data)) === m.hash) await saveImage(m.data);
    }
  }

  const off = broadcast.on((msg) => {
    if (!msg) return;
    if (msg.op === 'move') return onMove?.(msg);
    if (typeof msg.s !== 'string' || !(msg.n >= 1 && msg.n <= 100)) return;
    if (msg.id.startsWith('img-')) imageBusy.set(msg.id.slice(4), Date.now());
    const slot = inbox.get(msg.id) || { parts: [], got: 0, at: Date.now() };
    if (slot.parts[msg.i] === undefined) slot.got++;
    slot.parts[msg.i] = msg.s;
    inbox.set(msg.id, slot);
    for (const [id, s] of inbox) if (Date.now() - s.at > 60000) inbox.delete(id);
    if (slot.got < msg.n) return;
    inbox.delete(msg.id);
    let body;
    try {
      body = JSON.parse(slot.parts.join(''));
    } catch {
      return;
    }
    handle(body).catch((err) => console.warn('[กระดานสืบสวน]', err));
  });

  const timer = answer ? setInterval(requestMissing, 20000) : null;

  return {
    hello,
    sendItems,
    sendPool: (items) => sendItems(items, { op: 'pool' }),
    poolHello: (pid, name) => send({ op: 'pool-hello', pid, name }),
    peek: () => send({ op: 'peek' }),
    move: (data) => broadcast.send({ op: 'move', ...data }).catch(() => {}),
    stop() {
      off?.();
      clearInterval(timer);
    },
  };
}
