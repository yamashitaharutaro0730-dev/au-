import React, { useMemo, useState } from 'react';
import { useDbCollection, dbUpdateMany, dbPush } from '../useFirebase.js';
import { showToast } from '../utils.js';
import { isField, SCORE_DEF, CLOSE_GROUPS, groupOf, groupSort, maxOf } from '../evalScore.jsx';

// ===== 項目編集（管理者だけ）=====
// スキル評価の項目を、全員分まとめて追加・名前の変更・削除する
// 保存先：eval_data/persons/{キー}/skills（1人ずつ同じ項目を持っている）
// 追加した項目は、それぞれの区分の最後に入る（評価作成の下書きは項目の番号で覚えているので、番号がずれないように最後に足す）
export const ITEM_SECS = ['キャッチ力', 'クローズ力', 'ディレクション力'];
const arr = (v) => (Array.isArray(v) ? v.filter(Boolean) : v && typeof v === 'object' ? Object.values(v).filter(Boolean) : []);
const norm = (s) => String(s || '').normalize('NFKC').replace(/[\s　]/g, '');
const clone = (x) => JSON.parse(JSON.stringify(x));

export default function EvalItems({ persons, user }) {
  const [drafts] = useDbCollection('eval_drafts');
  const [sec, setSec] = useState(ITEM_SECS[0]);
  const [grp, setGrp] = useState(CLOSE_GROUPS[0]); // クローズ力のときだけ：スキル／スタンス
  const isClose = /クローズ/.test(sec);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [editKey, setEditKey] = useState(null); // 名前を変えている項目「区分｜名前」
  const [editName, setEditName] = useState('');
  const by = (user && user.name) || '管理者';

  // 今の項目（全員の項目をまとめたもの。現場評価は出さない）
  const groups = useMemo(() => {
    const map = {};
    ITEM_SECS.forEach((s) => { map[s] = []; });
    persons.forEach((p) => arr(p.skills).forEach((s) => {
      if (isField(s)) return;
      const sc = s.section || 'その他';
      if (!map[sc]) map[sc] = [];
      if (!map[sc].some((x) => x.item === s.item)) map[sc].push({ item: s.item, section: sc, group: s.group, count: 0, added: !!s.addedAt });
      map[sc].find((x) => x.item === s.item).count++;
    }));
    return Object.entries(map).map(([k, l]) => [k, groupSort(l)]);
  }, [persons]);
  const fieldOf = (p, s) => arr(p.skills).some((x) => isField(x) && SCORE_DEF.find((d) => d.sec.test(s))?.field.test(x.item || ''));
  const exists = (s, n, except) => groups.some(([g, l]) => g === s && l.some((x) => norm(x.item) === norm(n) && x.item !== except));

  // 全員分の skills を書きかえて、まとめて保存する
  const saveAll = async (change, summary, draftFix) => {
    setBusy(true);
    try {
      const up = {};
      persons.forEach((p) => {
        const before = arr(p.skills);
        const after = change(before);
        if (after) up[`eval_data/persons/${p.key}/skills`] = clone(after);
        // 評価作成の下書き（s0, s1…は項目の番号）を、消した項目に合わせてずらす
        const d = draftFix && (drafts || {})[p.key];
        if (d) { const fixed = draftFix(before, d); if (fixed) up[`eval_drafts/${p.key}`] = fixed; }
      });
      await dbUpdateMany(up);
      await dbPush('eval_history', { key: '__items', name: '評価項目', by, at: Date.now(), summary });
      return true;
    } catch (e) { showToast('保存できませんでした：' + e.message); return false; } finally { setBusy(false); }
  };

  const add = async (e) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setErr('スキルの名前を入れてください');
    if (exists(sec, n)) return setErr(`${sec}に「${n}」はもうあります`);
    setErr('');
    const where = isClose ? `${sec}（${grp}）` : sec;
    if (!window.confirm(`${where}に「${n}」を追加します。\n全員（${persons.length}人）の評価作成に出ます。よろしいですか？`)) return;
    const ok = await saveAll((list) => (list.some((s) => s.section === sec && s.item === n) ? null
      : [...list, { section: sec, ...(isClose ? { group: grp } : {}), item: n, view: '', rank: '', prev: '', comment: '', addedAt: Date.now() }]), `${where}に「${n}」を追加`);
    if (ok) { setName(''); showToast(`「${n}」を追加しました`); }
  };

  const rename = async (s, old) => {
    const n = editName.trim();
    if (!n) return showToast('名前が空です');
    if (n === old) return setEditKey(null);
    if (exists(s, n, old)) return showToast(`${s}に「${n}」はもうあります`);
    const ok = await saveAll((list) => (list.some((x) => x.section === s && x.item === old) ? list.map((x) => (x.section === s && x.item === old ? { ...x, item: n } : x)) : null), `「${old}」→「${n}」に名前を変更`);
    if (ok) { setEditKey(null); showToast(`「${old}」→「${n}」に変えました（全員分）`); }
  };

  const remove = async (s, item) => {
    if (!window.confirm(`「${item}」を削除します。\n全員分のこの項目のランクとコメントも消えます。よろしいですか？`)) return;
    const shift = (obj, idx) => {
      const out = {};
      Object.entries(obj || {}).forEach(([k, v]) => {
        const m = k.match(/^s(\d+)$/);
        if (!m) { out[k] = v; return; }
        const j = +m[1];
        if (j < idx) out[k] = v; else if (j > idx) out[`s${j - 1}`] = v;
      });
      return out;
    };
    const ok = await saveAll(
      (list) => (list.some((x) => x.section === s && x.item === item) ? list.filter((x) => !(x.section === s && x.item === item)) : null),
      `「${item}」を削除`,
      (before, d) => {
        const idx = before.findIndex((x) => x.section === s && x.item === item);
        return idx < 0 ? null : { ...d, next: shift(d.next, idx), cmt: shift(d.cmt, idx) };
      },
    );
    if (ok) showToast(`「${item}」を削除しました`);
  };

  if (!persons.length) return <div className="ev-note">評価一覧にメンバーがいません。</div>;

  return (
    <div className="ei">
      <div className="ev-card">
        <div className="ev-h" style={{ marginTop: 0 }}>評価項目を追加</div>
        <form className={`ei-form ${isClose ? 'four' : ''}`} onSubmit={add}>
          <label><small>区分</small>
            <select className="ev-inp" value={sec} onChange={(e) => setSec(e.target.value)}>{ITEM_SECS.map((s) => <option key={s}>{s}</option>)}</select>
          </label>
          {isClose && (
            <label><small>スキル／スタンス</small>
              <select className="ev-inp" value={grp} onChange={(e) => setGrp(e.target.value)}>{CLOSE_GROUPS.map((g) => <option key={g}>{g}</option>)}</select>
            </label>
          )}
          <label><small>追加するスキルの名前</small>
            <input className="ev-inp" value={name} onChange={(e) => { setName(e.target.value); setErr(''); }} placeholder="スキルの名前" autoComplete="off" />
          </label>
          <button className="ev-btn p" type="submit" disabled={busy}>{busy ? '保存中…' : '追加する'}</button>
        </form>
        {err && <div className="ei-err">{err}</div>}
        <div className="ev-note" style={{ marginTop: 6 }}>追加すると、全員の「評価作成」にこの項目が出ます。ランクは空欄から始まり、次の評価で付けます。</div>
      </div>

      <div className="ev-card">
        <div className="ev-h" style={{ marginTop: 0 }}>今の評価項目（全員共通）</div>
        <div className="ei-cols">
          {groups.map(([s, list]) => {
            const d = SCORE_DEF.find((x) => x.sec.test(s));
            const full = d ? maxOf(d, list, persons.some((p) => fieldOf(p, s))) : null;
            return (
              <div key={s} className="ei-sec">
                <div className="ei-sec-h">{s}<small>{list.length}項目{full != null ? `・満点${full}点` : ''}</small></div>
                {list.map((x, n) => {
                  const k = `${s}｜${x.item}`;
                  const g = groupOf(x), gh = g && g !== groupOf(list[n - 1] || {}) ? <div className="ei-grp">▼ {g}</div> : null;
                  return <React.Fragment key={k}>{gh}{editKey === k ? (
                    <div key={k} className="ei-it">
                      <input className="ev-inp" value={editName} onChange={(e) => setEditName(e.target.value)} aria-label="新しい名前" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') rename(s, x.item); }} />
                      <button className="ev-btn p" disabled={busy} onClick={() => rename(s, x.item)}>保存</button>
                      <button className="ev-btn" onClick={() => setEditKey(null)}>戻す</button>
                    </div>
                  ) : (
                    <div key={k} className="ei-it">
                      <span>{x.item}{x.added && <span className="ei-tag" style={{ marginLeft: 6 }}>追加</span>}{x.count < persons.length && <small className="ei-few">（{x.count}/{persons.length}人）</small>}</span>
                      <button className="ev-btn" disabled={busy} onClick={() => { setEditKey(k); setEditName(x.item); }}>名前を変える</button>
                      <button className="ev-btn ei-del" disabled={busy} onClick={() => remove(s, x.item)}>削除</button>
                    </div>
                  )}</React.Fragment>;
                })}
                {!list.length && <div className="ei-it"><span className="ev-note">項目がありません</span></div>}
              </div>
            );
          })}
        </div>
        <div className="ev-note" style={{ marginTop: 8 }}>満点は、項目の点数（クローズ力はスキル3.5点・スタンス10点）と現場評価から計算しています。名前の変更・削除は、全員分にまとめて反映されます。</div>
      </div>
    </div>
  );
}
