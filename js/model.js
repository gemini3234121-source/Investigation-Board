// โครงสร้างข้อมูลและกติกาการรวมข้อมูลจากหลายคน
export const MAX_TITLE = 80;
export const MAX_DETAIL = 2000;
export const PAPERS = ['aged', 'lined', 'kraft', 'news'];
export const LINK_KINDS = { rel: 'เชื่อมโยง', support: 'สนับสนุน', against: 'ขัดแย้ง' };

export function uid() {
  const a = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('');
}

// เวลาแก้ไขต้องเดินหน้าเสมอ แม้นาฬิกาเครื่องผู้เล่นจะไม่ตรงกัน
export const stamp = (...seen) => Math.max(Date.now(), ...seen.map((s) => (s || 0) + 1));

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0);
const ts = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const ID = /^[\w-]{1,90}$/;
export const isImageRef = (v) => /^https:\/\/\S+$/i.test(v) || /^local:[a-f0-9]{32}$/.test(v);

// ข้อมูลจากคนอื่นต้องผ่านการตรวจก่อนเก็บ
export function sanitize(e) {
  if (!e || typeof e !== 'object' || !ID.test(e.id || '')) return null;
  const base = { id: e.id, type: e.type, t: ts(e.t), del: !!e.del };
  if (e.type === 'link') {
    if (!ID.test(e.a || '') || !ID.test(e.b || '') || e.a === e.b) return null;
    return { ...base, a: e.a, b: e.b, kind: LINK_KINDS[e.kind] ? e.kind : 'rel', label: str(e.label, 40) };
  }
  // ของในคลัง prop ของ GM: to = '' คือส่วนรวม ไม่อย่างนั้นเป็นรหัสผู้เล่น
  if (e.type === 'prop') {
    if (e.to && !ID.test(e.to)) return null;
    const pic = e.del ? '' : str(e.img, 2000);
    return { ...base, title: e.del ? '' : str(e.title, MAX_TITLE), detail: e.del ? '' : str(e.detail, MAX_DETAIL), img: isImageRef(pic) ? pic : '', paper: PAPERS.includes(e.paper) ? e.paper : 'aged', to: e.to || '' };
  }
  if (e.type !== 'evidence' && e.type !== 'theory') return null;
  const img = str(e.img, 2000);
  return {
    ...base,
    title: str(e.title, MAX_TITLE),
    detail: str(e.detail, MAX_DETAIL),
    img: e.type === 'evidence' && isImageRef(img) ? img : '',
    paper: PAPERS.includes(e.paper) ? e.paper : 'aged',
    by: str(e.by, 60),
    ...(e.type === 'evidence' && e.prop ? { prop: true } : {}),
    x: num(e.x),
    y: num(e.y),
    z: ts(e.z),
    pt: ts(e.pt),
  };
}

const POS = ['x', 'y', 'z', 'pt'];
const contentOf = (e) => JSON.stringify(Object.keys(e).filter((k) => !POS.includes(k)).sort().map((k) => [k, e[k]]));

// เนื้อหา (t) กับตำแหน่ง (pt) แยกเวลากัน: คนหนึ่งแก้ข้อความ อีกคนย้ายกระดาษ ได้ทั้งคู่
export function merge(a, b) {
  if (!a) return b;
  const content = b.t > a.t || (b.t === a.t && contentOf(b) > contentOf(a)) ? b : a;
  if (content.type === 'link' || content.type === 'prop') return content;
  const bp = b.pt || 0;
  const ap = a.pt || 0;
  const pos = bp > ap || (bp === ap && `${b.x},${b.y}` > `${a.x},${a.y}`) ? b : a;
  return { ...content, x: pos.x, y: pos.y, z: pos.z, pt: pos.pt };
}

export const same = (a, b) => !!a && !!b && a.t === b.t && (a.pt || 0) === (b.pt || 0) && a.x === b.x && a.y === b.y && contentOf(a) === contentOf(b);
