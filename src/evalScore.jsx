import React from 'react';
// ===== 総合評価の自動計算（スプレッドシート「【原本】個別シート」の計算式と同じ）=====
// キャッチャー：キャッチ力の項目（秀5・優4・良3・可2・不可1）＋ 現場評価（キャッチ評価）×3
//   区切り：〜12 不可／〜21 可／〜30 良／〜39 優／それ以上 秀（満点45）
// クローズ　　：クローズ力の「スキル」各 秀3.5・優2.8・良2.1・可1.4・不可0.7
//              ＋「スタンス」各 秀10・優8・良6・可4・不可2 ＋ 現場評価（クローズ評価）×3（最大15）→ 四捨五入
//   区切り：〜35 不可／〜51 可／〜67 良／〜83 優／それ以上 秀（満点100）
// ディレクター：ディレクション力の項目（秀5…不可1）＋ 現場評価（ディレクター評価）×3
//   区切り：〜11 不可／〜19 可／〜27 良／〜35 優／それ以上 秀（満点40）
// 点数は全員の画面に出す（管理者・メンバーとも）。
export const PT = { 秀: 5, 優: 4, 良: 3, 可: 2, 不可: 1 };
// クローズ力の中の分け方（スキル／スタンス）。分けていない項目はスキル
export const CLOSE_GROUPS = ['スキル', 'スタンス'];
export const groupOf = (s) => (/クローズ/.test((s && s.section) || '') ? (s.group === 'スタンス' ? 'スタンス' : 'スキル') : '');
// 同じまとまりの中で、スキル → スタンスの順に並べる（元の並び順はそのまま）
export const groupSort = (list, get = (x) => x) => list.map((x, i) => [x, i]).sort((a, b) => (groupOf(get(a[0])) === 'スタンス') - (groupOf(get(b[0])) === 'スタンス') || a[1] - b[1]).map((x) => x[0]);
// 項目の一覧を、スキル → スタンスの順に並べて描く。クローズ力の中では「▼ スキル」「▼ スタンス」の見出しを入れる
// fn は (項目, 元の番号) を受け取って、行を返す（出さない項目は null）
export function groupedMap(list, fn) {
  const out = [];
  let last = null;
  groupSort((list || []).map((s, i) => [s, i]), (x) => x[0]).forEach(([s, i]) => {
    const el = fn(s, i);
    if (el == null) return;
    const g = groupOf(s);
    if (g && g !== last) out.push(<div key={`grp-${g}-${i}`} className="ev-grp">▼ {g}</div>);
    last = g || null;
    out.push(el);
  });
  return out;
}
export const SCORE_DEF = [
  { label: 'キャッチャー', sec: /キャッチ/, field: /キャッチ/, w: 3, itemW: () => 1, cut: [12, 21, 30, 39], max: 45 },
  { label: 'クローズ', sec: /クローズ/, field: /クローズ/, w: 3, itemW: (s) => (groupOf(s) === 'スタンス' ? 2 : 0.7), round: true, cut: [35, 51, 67, 83], max: 100 },
  { label: 'ディレクター', sec: /ディレク/, field: /ディレク/, w: 3, itemW: () => 1, cut: [11, 19, 27, 35], max: 40 },
];
// 満点（項目の数から計算。項目を足すと増える）
export const maxOf = (d, items, hasField) => Math.round((items.reduce((a, s) => a + 5 * d.itemW(s), 0) + (hasField ? 5 * d.w : 0)) * 10) / 10;
const fmtPt = (n) => String(Math.round(n * 10) / 10);
export const isField = (s) => /現場/.test(s.section || '');
const RANK_UP = ['不可', '可', '良', '優', '秀'];
const rankOf = (d, sc) => (sc <= d.cut[0] ? '不可' : sc <= d.cut[1] ? '可' : sc <= d.cut[2] ? '良' : sc <= d.cut[3] ? '優' : '秀');

// skills：[{ section, item, rank, prev }]。pick(s) で使うランクを選べる（評価作成で、まだ保存していない今回のランクを使うときなど）
// 戻り値：{ キャッチャー: { rank, score, max, prevRank, prevScore }, ... }（その区分の項目が無いときは入らない）
export function autoTotals(skills, pick = (s) => s.rank) {
  const list = Array.isArray(skills) ? skills.filter(Boolean) : [];
  const out = {};
  SCORE_DEF.forEach((d) => {
    const items = list.filter((s) => !isField(s) && d.sec.test(s.section || ''));
    if (!items.length) return;
    const field = list.find((s) => isField(s) && d.field.test(s.item || ''));
    const sum = (get) => { const v = items.reduce((a, s) => a + (PT[get(s)] || 0) * d.itemW(s), 0) + (field ? (PT[get(field)] || 0) * d.w : 0); return d.round ? Math.round(v) : Math.round(v * 10) / 10; };
    const has = (get) => items.some((s) => PT[get(s)]) || (field && PT[get(field)]);
    const score = sum(pick), prevScore = sum((s) => s.prev);
    // スタンスの項目があるのに、まだ1つもランクが付いていない（新しい配点に変わった直後）：総合ランクは出さず、今までのランクを残す
    const stance = items.filter((s) => groupOf(s) === 'スタンス');
    const pending = stance.length > 0 && !stance.some((s) => PT[pick(s)]);
    const rank = has(pick) && !pending ? rankOf(d, score) : '';
    const ri = RANK_UP.indexOf(rank);
    const next = ri >= 0 && ri < RANK_UP.length - 1 ? RANK_UP[ri + 1] : '';
    out[d.label] = {
      rank, score, max: Math.max(d.max, maxOf(d, items, !!field)),
      // 前回の時点でスタンスが未評価なら、前回のランクは比べられないので出さない
      prevRank: has((s) => s.prev) && !(stance.length > 0 && !stance.some((s) => PT[s.prev])) ? rankOf(d, prevScore) : '', prevScore,
      next, toNext: next ? d.cut[ri] + 1 - score : 0, // 次のランクまであと何点
      pending,
    };
  });
  return out;
}
// 保存用の totals（自動で出せない区分は、今までの値をそのまま使う）
export function totalsFromSkills(skills, oldTotals, labels) {
  const auto = autoTotals(skills);
  return labels.map((l) => {
    const old = (Array.isArray(oldTotals) ? oldTotals : []).find((t) => t && t.label === l) || { label: l, rank: '' };
    return auto[l] && !auto[l].pending ? { ...old, label: l, rank: auto[l].rank, prev: auto[l].prevRank } : old;
  });
}

// 1つの項目が何点か（現場評価は×3、クローズ力はスキル×0.7・スタンス×2）
export function itemPoint(s) {
  const p = PT[s && s.rank] || 0;
  if (!p) return null;
  if (isField(s)) { const d = SCORE_DEF.find((x) => x.field.test(s.item || '')); if (d) return { p, w: d.w, total: p * d.w }; }
  const d = SCORE_DEF.find((x) => x.sec.test((s && s.section) || ''));
  const w = d ? d.itemW(s) : 1;
  return { p, w, total: Math.round(p * w * 10) / 10 };
}
export const PointText = ({ s }) => { const x = itemPoint(s); return x ? <small className="ev-pt">{x.w > 1 && isField(s) ? `${x.p}×${x.w}=${fmtPt(x.total)}点` : `${fmtPt(x.total)}点`}</small> : null; };
export const NextText = ({ a }) => (a ? <span className="ev-next">{a.pending ? 'スタンス未評価（今のランクのまま）' : a.next ? <>あと<b>{a.toNext}点</b>で{a.next}</> : '最高ランク'}</span> : null);

// 点数のしくみ（開くと表が出る）
export function ScoreGuide() {
  const [open, setOpen] = React.useState(false);
  const R = ['不可', '可', '良', '優', '秀'];
  return (
    <div className="ev-guide">
      <button className="ev-guide-btn" onClick={() => setOpen(!open)} aria-expanded={open}>点数のしくみ<span>{open ? '▲' : '▼'}</span></button>
      {open && (
        <div className="ev-guide-body">
          <div className="ev-guide-line">キャッチ力・ディレクション力の項目：秀 5点・優 4点・良 3点・可 2点・不可 1点</div>
          <div className="ev-guide-line">クローズ力の項目：スキルは 秀 3.5点・優 2.8点・良 2.1点・可 1.4点・不可 0.7点、スタンスは 秀 10点・優 8点・良 6点・可 4点・不可 2点</div>
          <div className="ev-guide-line">現場評価：キャッチ評価・クローズ評価・ディレクター評価とも ×3（例：クローズ評価が優なら 4×3=12点）</div>
          <div className="ev-guide-line">総合評価＝その区分の項目の合計＋現場評価（クローズは四捨五入）</div>
          <table className="ev-guide-tbl">
            <thead><tr><th>総合評価</th>{R.map((r) => <th key={r}>{r}</th>)}<th>満点</th></tr></thead>
            <tbody>{SCORE_DEF.map((d) => (
              <tr key={d.label}><td>{d.label}</td>{R.map((r, i) => <td key={r}>{i === 0 ? `〜${d.cut[0]}` : i < 4 ? `${d.cut[i - 1] + 1}〜${d.cut[i]}` : `${d.cut[3] + 1}〜`}</td>)}<td>{d.max}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ===== 前回との比較：▲ 上昇／▼ 低下／➖ 維持 =====
export function rankDelta(now, prev) {
  if (!PT[now] || !PT[prev]) return null;
  const d = PT[now] - PT[prev];
  return d > 0 ? 'up' : d < 0 ? 'down' : 'same';
}
const DELTA_LABEL = { up: '▲ 上昇', down: '▼ 低下', same: '➖ 維持' };
export function DeltaTag({ now, prev }) {
  const k = rankDelta(now, prev);
  if (!k) return <span className="ev-dt none" />;
  return <span className={`ev-dt ${k}`}>{DELTA_LABEL[k]}</span>;
}
// 行の色（上昇＝薄いオレンジ、低下＝薄い青）
export const deltaRowClass = (now, prev) => { const k = rankDelta(now, prev); return k && k !== 'same' ? `dt-${k}` : ''; };
