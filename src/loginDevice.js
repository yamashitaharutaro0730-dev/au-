// ===== au navi のログイン：端末ごとの承認 =====
// アカウントは1人1つ（日報の fp_users）。端末はその人の下にぶら下げる：
//   fp_users/{uid}/devices/{端末ID} = { status: 'pending' | 'approved', label, requestedAt, approvedAt, first }
// ・first：はじめての申請（名簿にない名前で入った）ときの端末。本人の利用申請が承認されたら、この端末も一緒に承認扱い
// ・端末IDはこのブラウザの localStorage に保存（消すと別の端末扱いになる）

const DEVICE_KEY = 'aunavi_device';
export const WAIT_KEY = 'aunavi_waiting'; // 承認待ちの途中で閉じても、次に開いたら承認待ち画面に戻る

export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9-]/g, '');
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch { return 'nostorage'; }
}

// 管理画面で見分けるための、ざっくりした端末名
export function deviceLabel() {
  const ua = navigator.userAgent || '';
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || touchMac ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Androidスマホ' : 'Androidタブレット')
    : /Windows/.test(ua) ? 'Windows PC' : /Macintosh/.test(ua) ? 'Mac' : 'PC';
  const br = /Line\//.test(ua) ? 'LINE' : /CriOS|Chrome\//.test(ua) && !/Edg\//.test(ua) ? 'Chrome' : /Edg\//.test(ua) ? 'Edge' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${kind}・${br}` : kind;
}

// この端末でログインしてよいか
export function deviceOk(u, deviceId) {
  if (!u || !deviceId) return false;
  if (u.permission === 'pending' || u.permission === 'disabled') return false;
  const d = (u.devices || {})[deviceId];
  return !!d && (d.status === 'approved' || !!d.first);
}

// 管理者の承認を待っている端末（本人の利用申請と一緒に承認されるものは除く）
export function pendingDevices(u) {
  if (!u) return [];
  return Object.entries(u.devices || {}).filter(([, d]) => d && d.status === 'pending' && !(d.first && u.permission === 'pending'));
}

export const fmtDt = (t) => {
  if (!t) return '－';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}（${'日月火水木金土'[d.getDay()]}）${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
