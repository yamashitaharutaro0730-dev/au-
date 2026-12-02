import React, { useEffect, useState } from 'react';
import { ref, get, push, set, update, onValue } from 'firebase/database';
import { dbSet } from '../useFirebase.js';
import { INITIAL_PW } from '../utils.js';
import { db as npDb, ensureAnonAuth } from '../nippou/lib/firebase.js';
import { normName } from '../testStats.js';
import { getDeviceId, deviceLabel, deviceOk, WAIT_KEY, fmtDt } from '../loginDevice.js';

function slugId(name) {
  return btoa(unescape(encodeURIComponent(name.trim()))).replace(/=/g, '');
}
const readWait = () => { try { const w = JSON.parse(localStorage.getItem(WAIT_KEY) || 'null'); return w && w.uid ? w : null; } catch { return null; } };
const clearWait = () => { try { localStorage.removeItem(WAIT_KEY); } catch { /* なにもしない */ } };

// au navi のログイン：名前＋共通のパスワード
// ・自分でパスワードを決める設定はなし。共通のパスワードで入ると、管理者の承認待ちになる
// ・承認されると、この画面から自動でログイン。それ以降、この端末ではログインしたまま
// ・別の端末で入るときは、その端末をもう一度承認してもらう（アカウントは1人1つのまま。端末だけが増える）
// ・名簿にない名前は、名簿に「申請中」として1件だけ作る（同じ名前があれば、それを使う）
export default function Login({ onLogin, profiles, notice }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [wait, setWait] = useState(readWait); // { uid, name, isNew, at }
  const [msg, setMsg] = useState(null); // { ok, text }
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false); // 承認された（ホームへ移動中）

  // 用語集側のプロフィール（テスト結果の記録用）も用意してログイン完了
  const finish = async (uid, u) => {
    const nm = (u.name || name).trim();
    const id = slugId(nm);
    const existing = profiles?.[id];
    if (!existing) await dbSet('user_profiles/' + id, { name: nm, updatedAt: Date.now() });
    const deviceId = getDeviceId();
    const user = { name: nm, id, uid, deviceId, permission: u.permission || 'edit', pos: existing?.pos || '', closerRank: existing?.closerRank || '' };
    try {
      await set(push(ref(npDb, 'fp_login_logs')), { uid, name: nm, loginAt: Date.now(), loginAtStr: new Date().toLocaleString('ja-JP'), via: 'au navi', device: deviceLabel() });
      await update(ref(npDb, `fp_users/${uid}`), { lastLogin: Date.now(), [`devices/${deviceId}/lastLogin`]: Date.now() });
    } catch { /* 記録に失敗してもログインは続ける */ }
    clearWait();
    localStorage.setItem('autest_user', JSON.stringify(user));
    onLogin(user);
  };

  const startWait = (w) => {
    const next = { ...w, at: w.at || Date.now() };
    localStorage.setItem(WAIT_KEY, JSON.stringify(next));
    setWait(next);
  };

  // 承認待ち：名簿の自分の行を見張って、承認されたらそのままログイン
  useEffect(() => {
    if (!wait) return undefined;
    let unsub = () => {};
    let alive = true;
    let fired = false;
    const deviceId = getDeviceId();
    ensureAnonAuth().then(() => {
      if (!alive) return;
      unsub = onValue(ref(npDb, `fp_users/${wait.uid}`), (snap) => {
        const u = snap.val();
        if (fired) return undefined;
        const back = (text) => { clearWait(); setWait(null); setMsg({ ok: false, text }); };
        if (!u) return back('申請が見つかりませんでした。取り消されたか、管理者に削除された可能性があります。');
        if (u.permission === 'disabled') return back('管理者に承認されませんでした。');
        if (deviceOk(u, deviceId)) {
          fired = true;
          setDone(true);
          setTimeout(() => { if (alive) finish(wait.uid, u); }, 1200);
          return undefined;
        }
        if (!(u.devices || {})[deviceId]) return back('この端末でのログインは承認されませんでした。');
        return undefined;
      }, () => { /* 通信できないときは待ち続ける */ });
    });
    return () => { alive = false; unsub(); };
  }, [wait?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const doLogin = async () => {
    const nm = name.trim();
    if (!nm || !password) return setMsg({ ok: false, text: '名前とパスワードを入力してください' });
    if (password !== INITIAL_PW) return setMsg({ ok: false, text: '名前またはパスワードが違います' });
    setLoading(true); setMsg(null);
    try {
      await ensureAnonAuth();
      const deviceId = getDeviceId();
      const dev = { status: 'pending', label: deviceLabel(), requestedAt: Date.now() };
      const snap = await get(ref(npDb, 'fp_users'));
      // 同じ名前（スペース・全角半角の違いは無視）が複数あるときは、承認済みのもの → 最後にログインしたもの、の順で使う
      let entry = null;
      const rank = (u) => [u.permission && u.permission !== 'pending' ? 1 : 0, u.lastLogin || u.createdAt || 0];
      snap.forEach((c) => {
        const u = c.val();
        if (!u || normName(u.name) !== normName(nm)) return;
        if (!entry) { entry = [c.key, u]; return; }
        const a = rank(u), b = rank(entry[1]);
        if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) entry = [c.key, u];
      });

      if (!entry) {
        // 名簿にない名前：利用申請として1件だけ作る
        const r = push(ref(npDb, 'fp_users'));
        await set(r, { name: nm, permission: 'pending', createdAt: Date.now(), via: 'au navi', devices: { [deviceId]: { ...dev, first: true } } });
        startWait({ uid: r.key, name: nm, isNew: true });
      } else {
        const [uid, u] = entry;
        if (u.permission === 'disabled') setMsg({ ok: false, text: 'このアカウントはログインが禁止されています' });
        else if (deviceOk(u, deviceId)) await finish(uid, u);
        else {
          const cur = (u.devices || {})[deviceId];
          const isNew = u.permission === 'pending';
          // 申請中の人の最初の端末は、利用申請と一緒に承認される
          const first = isNew && !Object.keys(u.devices || {}).some((k) => k !== deviceId);
          if (!cur || cur.status !== 'pending') await set(ref(npDb, `fp_users/${uid}/devices/${deviceId}`), first ? { ...dev, first: true } : dev);
          startWait({ uid, name: u.name || nm, isNew, at: cur?.requestedAt });
        }
      }
    } catch (e) {
      setMsg({ ok: false, text: 'エラー：' + e.message });
    }
    setLoading(false);
  };

  // 申請を取り消す（名前を間違えたとき）。はじめての利用申請なら名簿の行ごと、それ以外はこの端末の申請だけ消す
  const cancel = async () => {
    if (!wait) return;
    setLoading(true);
    try {
      await ensureAnonAuth();
      const snap = await get(ref(npDb, `fp_users/${wait.uid}`));
      const u = snap.val();
      const deviceId = getDeviceId();
      if (u && u.permission === 'pending' && u.via === 'au navi' && !Object.keys(u.devices || {}).some((k) => k !== deviceId)) await set(ref(npDb, `fp_users/${wait.uid}`), null);
      else if (u) await set(ref(npDb, `fp_users/${wait.uid}/devices/${deviceId}`), null);
    } catch { /* 消せなくても画面は戻す */ }
    clearWait(); setWait(null); setPassword(''); setMsg(null);
    setLoading(false);
  };

  const header = <div className="hdr"><div className="logo"><div className="logo-mark">au</div><h1>au navi</h1></div></div>;

  if (wait) {
    return (
      <div className="page">
        {header}
        <div className="t-body au-wait">
          {done ? (
            <div className="au-wait-done">
              <div className="au-wait-icon ok" aria-hidden="true">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#047857" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </div>
              <div className="au-wait-title">承認されました</div>
              <div className="au-wait-sub">{wait.name}さん、ようこそ。<br />ホーム画面に移動しています…</div>
            </div>
          ) : (<>
            <div className="au-wait-head">
              <div className="au-wait-icon" aria-hidden="true">
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#cc4f00" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2h12M6 22h12" /><path d="M7 2v4a5 5 0 0 0 10 0V2" /><path d="M7 22v-4a5 5 0 0 1 10 0v4" /></svg>
              </div>
              <div className="au-wait-title">管理者の承認待ちです</div>
              <div className="au-wait-sub">管理者が承認すると、この画面から<br />自動でログインします。</div>
            </div>
            <div className="t-card au-wait-card">
              <div className="t-card-title" style={{ marginBottom: 0 }}>申請内容</div>
              <div className="au-wait-row"><span>名前</span><b>{wait.name}</b></div>
              <div className="au-wait-row"><span>申請日時</span><b>{fmtDt(wait.at)}</b></div>
              <div className="au-wait-row"><span>内容</span><b>{wait.isNew ? 'はじめての利用申請' : 'この端末でのログイン'}</b></div>
              <div className="au-wait-row"><span>状態</span><span className="au-wait-pill">承認待ち</span></div>
              <div className="au-wait-live"><span className="au-wait-dot" aria-hidden="true"><i /><i /></span>承認されたかを自動で確認しています</div>
            </div>
            <div className="au-login-note" style={{ marginTop: 0 }}>この画面は閉じても大丈夫です。次に開いたときに承認されていれば、そのままログインします。急ぎのときは、管理者に直接声をかけてください。</div>
            <button className="tbtn tbtn-outline mt13" disabled={loading} onClick={cancel}>申請を取り消して入り直す</button>
            <div className="au-login-note" style={{ textAlign: 'center' }}>名前を間違えたときはこちら</div>
          </>)}
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      {header}
      <div className="t-body">
        <div style={{ textAlign: 'center', padding: '20px 0 18px' }}>
          <div className="fw8" style={{ fontSize: '1.15rem' }}>ログイン</div>
          <div className="ts mt8">名前とパスワードを入力してください</div>
        </div>
        {notice && <div className="au-login-msg ng" style={{ marginTop: 0, marginBottom: 12 }}>{notice}</div>}
        <div className="t-card">
          <div className="form-group"><label>名前 <span className="req">*</span></label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：山田 太郎" autoComplete="username" /></div>
          <div className="form-group"><label>パスワード <span className="req">*</span></label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" onKeyDown={(e) => e.key === 'Enter' && doLogin()} /></div>
          <button className="tbtn tbtn-primary mt13" disabled={loading} onClick={doLogin}>{loading ? '確認中...' : 'ログイン'}</button>
          <div className="au-login-note">名簿に登録されている名前と、共通のパスワードで入ってください。管理者に承認依頼が届き、承認されるとそのまま使えるようになります。別のスマホやPCで入るときも、その端末をもう一度承認してもらいます。</div>
          {msg && <div className={`au-login-msg ${msg.ok ? 'ok' : 'ng'}`}>{msg.text}</div>}
        </div>
      </div>
    </div>
  );
}
