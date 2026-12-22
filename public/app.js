const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const pct = (v, d = 1) =>
  v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`;
const numFmt = (v, d = 2) =>
  v == null || !Number.isFinite(v) ? '—' : Number(v).toFixed(d);

let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4500);
}

async function apiGet(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const state = {
  status: null,
  datesLoaded: false,
  dates: [],
  fixtures: [],
  selectedMatchId: null,
  teamsCache: new Map(),
  h2hInited: false,
  oddsInited: false,
  btLoaded: false,
};

// ---- Tabs & hash routing ----
const VALID_TABS = new Set(['fixtures', 'h2h', 'parlay', 'odds', 'backtest']);

function switchTab(tab, pushHash = true) {
  if (!VALID_TABS.has(tab)) tab = 'fixtures';
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  if (pushHash && location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);

  if (tab === 'fixtures' && state.status?.ready && !state.datesLoaded) loadDatesAndFixtures();
  if (tab === 'h2h' && state.status?.ready && !state.h2hInited) initH2h();
  if (tab === 'parlay' && state.status?.ready && !state.datesLoaded) loadDatesAndFixtures();
  if (tab === 'odds' && !state.oddsInited) {
    state.oddsInited = true;
    runOddsConvert();
    runRemoveVig();
    runEvCalc();
    runParlayCalc();
  }
}

$$('.tab-btn').forEach((btn) =>
  btn.addEventListener('click', () => switchTab(btn.dataset.tab)),
);
window.addEventListener('hashchange', () => {
  const t = location.hash.replace(/^#/, '');
  if (VALID_TABS.has(t)) switchTab(t, false);
});

// ---- Status polling ----
async function pollStatus() {
  try {
    const s = await apiGet('/api/status');
    const badge = $('#status-badge');
    const text = $('#status-text');
    if (!s.ready) {
      badge.className = 'status-badge loading';
      text.textContent = '模型加载中…';
      setTimeout(pollStatus, 1500);
      return;
    }
    state.status = s;
    badge.className = `status-badge ready ${s.mode}`;
    const modeLabel = s.mode === 'live' ? '实时' : '本地';
    text.textContent = `${modeLabel} · ${s.historyMatches} 场 · 参考 ${s.referenceDate}`;

    const activeTab = $('.tab-btn.active')?.dataset.tab ?? 'fixtures';
    if (activeTab === 'fixtures' || activeTab === 'parlay') loadDatesAndFixtures();
    if (activeTab === 'h2h') initH2h();
  } catch (e) {
    showToast(e.message);
    setTimeout(pollStatus, 2500);
  }
}

// ---- Shared detail renderer (markets table + 6x6 heatmap + explanation) ----
function renderDetailHtml(m) {
  const marketBlock = m.components?.market
    ? `<span class="badge">市场 1X2：主 ${pct(m.components.market.H)} / 平 ${pct(m.components.market.D)} / 客 ${pct(m.components.market.A)}</span>`
    : '<span class="badge">无市场赔率</span>';

  const topHtml = m.topScores
    .map((s) => `<span class="badge">${esc(s.score)} (${pct(s.p)})</span>`)
    .join(' ');

  const marketRows = m.markets
    .map((mk) => {
      const evCls = mk.ev == null ? '' : mk.ev > 0 ? 'pos' : 'neg';
      const evStr = mk.ev == null ? '—' : `${mk.ev >= 0 ? '+' : ''}${(mk.ev * 100).toFixed(1)}%`;
      return `<tr>
        <td>${esc(mk.label)}</td>
        <td>${pct(mk.win)}</td>
        <td>${numFmt(mk.fairPrice)}</td>
        <td>${numFmt(mk.price)}</td>
        <td class="${evCls}">${evStr}</td>
      </tr>`;
    })
    .join('');

  const flatMax = Math.max(0.01, ...m.heatmap.flat());
  const heatRows = m.heatmap
    .map((row, x) => {
      const cells = row
        .map((val) => {
          const alpha = Math.min(0.85, 0.08 + (val / flatMax) * 0.72);
          return `<td style="background: rgba(34, 197, 94, ${alpha.toFixed(2)});">${(val * 100).toFixed(1)}%</td>`;
        })
        .join('');
      return `<tr><th>主 ${x}</th>${cells}</tr>`;
    })
    .join('');

  const explainHtml = m.explanation.map((l) => `<li>${esc(l)}</li>`).join('');

  return `
    <div class="detail-header">
      <div>
        <h2>${esc(m.home)} vs ${esc(m.away)}</h2>
        <div class="muted">${esc(m.leagueName)} · ${esc(m.date)}${m.kickoff ? ` ${esc(m.kickoff.slice(11, 16))}` : ''} · 期望进球 ${numFmt(m.lam)} – ${numFmt(m.mu)}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <span class="badge green">置信度 ${pct(m.confidence, 0)}</span>
        ${marketBlock}
      </div>
    </div>
    <div style="margin-bottom:12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
      <span class="muted">最可能比分：</span>${topHtml}
    </div>
    <div class="detail-grid">
      <div class="table-wrap">
        <h3 style="margin:0 0 8px;font-size:0.95rem;">全盘口概率与期望收益</h3>
        <table>
          <thead><tr><th>盘口</th><th>模型概率</th><th>公平赔率</th><th>市场赔率</th><th>EV</th></tr></thead>
          <tbody>${marketRows}</tbody>
        </table>
      </div>
      <div class="table-wrap">
        <h3 style="margin:0 0 8px;font-size:0.95rem;">比分概率热力图（0–5 球）</h3>
        <table class="heatmap-table">
          <thead><tr><th>主\\客</th><th>0</th><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th></tr></thead>
          <tbody>${heatRows}</tbody>
        </table>
      </div>
    </div>
    <ul class="explain-list">${explainHtml}</ul>
  `;
}

// ---- 1. 赛程预测 ----
async function loadDatesAndFixtures() {
  if (state.datesLoaded) return;
  state.datesLoaded = true;
  const notice = $('#fix-notice');
  const pNotice = $('#parlay-notice');
  try {
    const { dates } = await apiGet('/api/dates');
    state.dates = dates;
    const opts = dates.length
      ? dates.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')
      : '<option value="">暂无可用赛程</option>';
    $('#fix-date').innerHTML = opts;
    $('#parlay-date').innerHTML = opts;
    notice.classList.add('hidden');
    pNotice.classList.add('hidden');
    if (dates.length) await loadFixtures(dates[0]);
  } catch (e) {
    state.datesLoaded = false;
    if (e.status === 503) {
      notice.textContent = e.message;
      notice.classList.remove('hidden');
      pNotice.textContent = e.message;
      pNotice.classList.remove('hidden');
      $('#fix-date').innerHTML = '<option value="">离线不可用</option>';
      $('#parlay-date').innerHTML = '<option value="">离线不可用</option>';
      $('#fix-grid').innerHTML = '';
      $('#fix-detail').classList.add('hidden');
    } else {
      showToast(e.message);
    }
  }
}

async function loadFixtures(date) {
  if (!date) return;
  $('#fix-meta').textContent = '加载赛程中…';
  $('#fix-detail').classList.add('hidden');
  state.selectedMatchId = null;
  try {
    const data = await apiGet(`/api/fixtures?date=${encodeURIComponent(date)}`);
    state.fixtures = data.matches || [];
    $('#fix-meta').textContent = `共 ${state.fixtures.length} 场 · 来源 ${data.source}`;

    const leagues = new Map();
    for (const m of state.fixtures) leagues.set(m.league, m.leagueName);
    const lSel = $('#fix-league');
    const prev = lSel.value;
    lSel.innerHTML =
      '<option value="">全部联赛</option>' +
      [...leagues.entries()]
        .map(([code, name]) => `<option value="${esc(code)}">${esc(name)} (${esc(code)})</option>`)
        .join('');
    if (leagues.has(prev)) lSel.value = prev;
    renderFixtures();
  } catch (e) {
    $('#fix-meta').textContent = '';
    if (e.status === 503) {
      $('#fix-notice').textContent = e.message;
      $('#fix-notice').classList.remove('hidden');
    } else {
      showToast(e.message);
    }
  }
}

function renderFixtures() {
  const leagueFilter = $('#fix-league').value;
  const sortBy = $('#fix-sort').value;
  let list = state.fixtures.filter((m) => !leagueFilter || m.league === leagueFilter);
  if (sortBy === 'confidence') list = [...list].sort((a, b) => b.confidence - a.confidence);
  else if (sortBy === 'homeProb') list = [...list].sort((a, b) => b.p.H - a.p.H);
  else list = [...list].sort((a, b) => (a.kickoff ?? '').localeCompare(b.kickoff ?? ''));

  const grid = $('#fix-grid');
  if (list.length === 0) {
    grid.innerHTML = '<div class="card muted">该条件下暂无比赛。</div>';
    return;
  }

  grid.innerHTML = list
    .map((m) => {
      const top = m.topScores[0];
      const mk = m.components?.market;
      const selected = m.matchId === state.selectedMatchId ? ' selected' : '';
      return `
        <article class="match-card${selected}" data-id="${esc(m.matchId)}">
          <div class="mc-top">
            <span class="badge">${esc(m.leagueName)}</span>
            <span>${esc(m.kickoff ? m.kickoff.slice(11, 16) : m.date)}</span>
          </div>
          <div class="mc-teams">
            <span>${esc(m.home)} vs ${esc(m.away)}</span>
            <span class="mc-xg">xG ${numFmt(m.lam)}–${numFmt(m.mu)}</span>
          </div>
          <div class="prob-bar" title="主胜 / 平 / 客胜">
            <div class="pb-h" style="width:${(m.p.H * 100).toFixed(1)}%">${pct(m.p.H, 0)}</div>
            <div class="pb-d" style="width:${(m.p.D * 100).toFixed(1)}%">${pct(m.p.D, 0)}</div>
            <div class="pb-a" style="width:${(m.p.A * 100).toFixed(1)}%">${pct(m.p.A, 0)}</div>
          </div>
          <div class="mc-foot">
            <span>最可能比分 ${top ? `${esc(top.score)} (${pct(top.p)})` : '—'}</span>
            <span class="conf-wrap">
              <span>置信度 ${pct(m.confidence, 0)}</span>
              <span class="conf-bar"><span class="conf-fill" style="width:${(m.confidence * 100).toFixed(0)}%"></span></span>
            </span>
          </div>
          ${mk ? `<div class="mc-market">模型 vs 市场：主 ${pct(m.p.H)}/${pct(mk.H)} · 平 ${pct(m.p.D)}/${pct(mk.D)} · 客 ${pct(m.p.A)}/${pct(mk.A)}</div>` : ''}
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.match-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedMatchId = card.dataset.id;
      renderFixtures();
      const match = state.fixtures.find((x) => x.matchId === state.selectedMatchId);
      if (match) {
        const detail = $('#fix-detail');
        detail.innerHTML = renderDetailHtml(match);
        detail.classList.remove('hidden');
        detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  });
}

$('#fix-date').addEventListener('change', (e) => loadFixtures(e.target.value));
$('#fix-league').addEventListener('change', renderFixtures);
$('#fix-sort').addEventListener('change', renderFixtures);

// ---- 2. 球队对决 ----
async function initH2h() {
  if (!state.status?.leagues?.length || state.h2hInited) return;
  state.h2hInited = true;
  const sel = $('#h2h-league');
  sel.innerHTML = state.status.leagues
    .map((l) => `<option value="${esc(l.code)}">${esc(l.name)} (${esc(l.code)})</option>`)
    .join('');
  await loadTeamsForLeague(sel.value);
}

async function loadTeamsForLeague(league) {
  try {
    let teams = state.teamsCache.get(league);
    if (!teams) {
      const res = await apiGet(`/api/teams?league=${encodeURIComponent(league)}`);
      teams = res.teams;
      state.teamsCache.set(league, teams);
    }
    const opts = teams.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    $('#h2h-home').innerHTML = opts;
    $('#h2h-away').innerHTML = opts;
    if (teams.length > 1) $('#h2h-away').selectedIndex = 1;
  } catch (e) {
    showToast(e.message);
  }
}

$('#h2h-league').addEventListener('change', (e) => loadTeamsForLeague(e.target.value));

$('#h2h-submit').addEventListener('click', async () => {
  const league = $('#h2h-league').value;
  const home = $('#h2h-home').value;
  const away = $('#h2h-away').value;
  const params = new URLSearchParams({ league, home, away });
  const oh = $('#h2h-oh').value.trim();
  const od = $('#h2h-od').value.trim();
  const oa = $('#h2h-oa').value.trim();
  if (oh && od && oa) {
    params.set('oddsH', oh);
    params.set('oddsD', od);
    params.set('oddsA', oa);
  }

  try {
    const data = await apiGet(`/api/h2h?${params.toString()}`);
    $('#h2h-result').classList.remove('hidden');
    $('#h2h-detail').innerHTML = renderDetailHtml(data.prediction);

    const renderForm = (title, items) => {
      const labelMap = { W: '胜', D: '平', L: '负' };
      if (!items.length) return `<p class="muted">${esc(title)}：暂无近期记录</p>`;
      const chips = items
        .map(
          (f) =>
            `<span class="chip chip-${f.result}" title="${esc(f.date)} ${esc(f.venue)} vs ${esc(f.opponent)} ${esc(f.score)}">${labelMap[f.result]} ${esc(f.score)} vs ${esc(f.opponent)}</span>`,
        )
        .join('');
      return `<div><strong>${esc(title)} 近期 5 场</strong><div class="form-chips">${chips}</div></div>`;
    };

    $('#h2h-form-card').innerHTML =
      `<h3 style="margin:0 0 10px;font-size:1rem;">近期状态</h3>` +
      renderForm(home, data.form.home) +
      renderForm(away, data.form.away);

    const meetingsHtml = data.meetings.length
      ? `<table><thead><tr><th>日期</th><th>联赛</th><th>对阵</th><th>比分</th></tr></thead><tbody>${data.meetings
          .map(
            (x) =>
              `<tr><td>${esc(x.date)}</td><td>${esc(x.league)}</td><td>${esc(x.home)} vs ${esc(x.away)}</td><td>${x.homeGoals}-${x.awayGoals}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p class="muted">近期两队暂无交锋记录。</p>';
    $('#h2h-meetings-card').innerHTML = `<h3 style="margin:0 0 10px;font-size:1rem;">历史交锋</h3>${meetingsHtml}`;
  } catch (e) {
    showToast(e.message);
  }
});

// ---- 3. 串关推荐 ----
$('#parlay-submit').addEventListener('click', async () => {
  const date = $('#parlay-date').value;
  if (!date) {
    showToast('当前无可用比赛日期');
    return;
  }
  const bankroll = Number($('#parlay-bankroll').value) || 1000;
  const onlyPositiveEv = $('#parlay-ev').checked ? '1' : '0';
  const cols = $('#parlay-columns');
  cols.innerHTML = '<div class="card muted">正在计算串关方案…</div>';
  try {
    const data = await apiGet(
      `/api/recommend?date=${encodeURIComponent(date)}&bankroll=${bankroll}&onlyPositiveEv=${onlyPositiveEv}`,
    );
    const warnBox = $('#parlay-warnings');
    if (data.warnings?.length) {
      warnBox.innerHTML = `<strong>提示：</strong><ul>${data.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    const plan = data.plan;
    const planEl = $('#parlay-plan');
    planEl.innerHTML = `
      <span>本金：<strong>¥${numFmt(plan.bankroll, 0)}</strong></span>
      <span>分数凯利：<strong>${numFmt(plan.fractionKelly, 2)}</strong></span>
      <span>单串上限：<strong>${pct(plan.maxStakePerParlay)}</strong></span>
      <span>当日总敞口：<strong>${pct(plan.dailyExposureUsed)} / ${pct(plan.maxDailyExposure)}</strong></span>
      <span class="muted">来源：${esc(data.source)}</span>
    `;
    planEl.classList.remove('hidden');

    const styles = [
      { key: 'safe', title: '稳健风格', desc: '高命中率优先，2–3 串' },
      { key: 'balanced', title: '均衡风格', desc: '命中率与赔率平衡' },
      { key: 'aggressive', title: '进取风格', desc: '高赔率高回报倾向' },
    ];

    cols.innerHTML = styles
      .map((st) => {
        const list = data.parlays?.[st.key] ?? [];
        const cards = list.length
          ? list
              .map((p) => {
                const stakeAmt = p.stakeFraction * plan.bankroll;
                const ev = p.metrics.ev;
                const evCls = ev == null ? '' : ev >= 0 ? 'pos' : 'neg';
                const evText = ev == null ? '—' : `${ev >= 0 ? '+' : ''}${(ev * 100).toFixed(1)}%`;
                const legsHtml = p.legs
                  .map(
                    (l) => `<li>
                      <span>${esc(l.home)} vs ${esc(l.away)} · <strong>${esc(l.label)}</strong></span>
                      <span>${l.price != null ? `@${numFmt(l.price)}` : '无赔率'} (${pct(l.prob)})</span>
                    </li>`,
                  )
                  .join('');
                return `<div class="parlay-card">
                  <ul class="parlay-legs">${legsHtml}</ul>
                  <div class="parlay-metrics">
                    <div>组合赔率：<strong>${numFmt(p.metrics.combinedOdds)}</strong></div>
                    <div>命中概率：<strong>${pct(p.metrics.pSuccess)}</strong></div>
                    <div>全胜概率：<strong>${pct(p.metrics.pFullWin)}</strong></div>
                    <div>期望 EV：<span class="${evCls}">${evText}</span></div>
                    <div style="grid-column:span 2;">建议注码：<strong>¥${stakeAmt.toFixed(1)}</strong>（${pct(p.stakeFraction)}）</div>
                  </div>
                </div>`;
              })
              .join('')
          : '<div class="parlay-card muted">该风格下暂无满足条件的组合。</div>';

        return `<div class="parlay-col">
          <h3>${st.title} <span class="muted" style="font-weight:400;font-size:0.8rem;">${st.desc}</span></h3>
          ${cards}
        </div>`;
      })
      .join('');
  } catch (e) {
    cols.innerHTML = '';
    if (e.status === 503) {
      $('#parlay-notice').textContent = e.message;
      $('#parlay-notice').classList.remove('hidden');
    } else {
      showToast(e.message);
    }
  }
});

// ---- 4. 赔率换算 ----
async function runOddsConvert() {
  const value = $('#odds-val').value.trim();
  const format = $('#odds-fmt').value;
  try {
    const d = await apiGet(
      `/api/odds?value=${encodeURIComponent(value)}&format=${encodeURIComponent(format)}`,
    );
    $('#odds-out').innerHTML = `
      <div class="kv-grid">
        <div class="kv-box"><div class="k">隐含胜率</div><div class="v">${pct(d.impliedProbability, 2)}</div></div>
        <div class="kv-box"><div class="k">十进制（欧赔）</div><div class="v">${numFmt(d.decimal, 3)}</div></div>
        <div class="kv-box"><div class="k">分数赔率</div><div class="v">${esc(d.fractional)}</div></div>
        <div class="kv-box"><div class="k">美式赔率</div><div class="v">${esc(d.american)}</div></div>
        <div class="kv-box"><div class="k">香港盘</div><div class="v">${numFmt(d.hongkong, 3)}</div></div>
        <div class="kv-box"><div class="k">马来盘 / 印尼盘</div><div class="v">${numFmt(d.malay, 3)} / ${numFmt(d.indonesian, 3)}</div></div>
      </div>
    `;
  } catch (e) {
    $('#odds-out').innerHTML = `<span class="neg">${esc(e.message)}</span>`;
  }
}

async function runRemoveVig() {
  const odds = $('#vig-odds').value.trim();
  const method = $('#vig-method').value;
  try {
    const d = await apiGet(
      `/api/implied?odds=${encodeURIComponent(odds)}&method=${encodeURIComponent(method)}`,
    );
    const rows = d.odds
      .map(
        (o, i) => `<tr>
          <td>第 ${i + 1} 项</td>
          <td>${numFmt(o)}</td>
          <td>${pct(d.rawImplied[i], 2)}</td>
          <td><strong>${pct(d.probabilities[i], 2)}</strong></td>
          <td>${numFmt(d.fairOdds[i])}</td>
        </tr>`,
      )
      .join('');
    $('#vig-out').innerHTML = `
      <div class="muted" style="margin-bottom:8px;">抽水率 <strong>${pct(d.margin, 2)}</strong> · 返还率 <strong>${pct(d.payoutRatio, 2)}</strong></div>
      <div class="table-wrap"><table>
        <thead><tr><th>选项</th><th>原始赔率</th><th>原始概率</th><th>去水概率</th><th>公平赔率</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    `;
  } catch (e) {
    $('#vig-out').innerHTML = `<span class="neg">${esc(e.message)}</span>`;
  }
}

async function runEvCalc() {
  const probPct = Number($('#ev-prob').value);
  const odds = Number($('#ev-odds').value);
  try {
    const d = await apiGet(`/api/ev?prob=${encodeURIComponent(probPct / 100)}&odds=${encodeURIComponent(odds)}`);
    const evCls = d.ev >= 0 ? 'pos' : 'neg';
    $('#ev-out').innerHTML = `
      <div class="kv-grid">
        <div class="kv-box"><div class="k">期望收益 EV</div><div class="v ${evCls}">${d.ev >= 0 ? '+' : ''}${(d.ev * 100).toFixed(2)}%</div></div>
        <div class="kv-box"><div class="k">盈亏平衡概率</div><div class="v">${pct(d.breakEven, 2)}</div></div>
        <div class="kv-box"><div class="k">全凯利比例</div><div class="v">${pct(d.kelly, 2)}</div></div>
      </div>
      <div style="margin-top:8px;">结论：<span class="${d.shouldBet ? 'pos' : 'neg'}">${d.shouldBet ? '建议投注（具备正期望，实盘建议取半凯利或 1/4 凯利）' : '不建议投注（期望收益为负）'}</span></div>
    `;
  } catch (e) {
    $('#ev-out').innerHTML = `<span class="neg">${esc(e.message)}</span>`;
  }
}

async function runParlayCalc() {
  const odds = $('#parlay-calc-odds').value.trim();
  const probs = $('#parlay-calc-probs').value.trim();
  const q = new URLSearchParams({ odds });
  if (probs) q.set('probs', probs);
  try {
    const d = await apiGet(`/api/parlay?${q.toString()}`);
    const evCls = d.ev == null ? '' : d.ev >= 0 ? 'pos' : 'neg';
    $('#parlay-calc-out').innerHTML = `
      <div class="kv-grid">
        <div class="kv-box"><div class="k">组合赔率（${d.legs} 串）</div><div class="v">${numFmt(d.combinedOdds)}</div></div>
        <div class="kv-box"><div class="k">联合命中概率</div><div class="v">${d.probability == null ? '—' : pct(d.probability, 2)}</div></div>
        <div class="kv-box"><div class="k">串关 EV</div><div class="v ${evCls}">${d.ev == null ? '—' : `${d.ev >= 0 ? '+' : ''}${(d.ev * 100).toFixed(2)}%`}</div></div>
      </div>
    `;
  } catch (e) {
    $('#parlay-calc-out').innerHTML = `<span class="neg">${esc(e.message)}</span>`;
  }
}

$('#odds-calc').addEventListener('click', runOddsConvert);
$('#vig-calc').addEventListener('click', runRemoveVig);
$('#ev-calc').addEventListener('click', runEvCalc);
$('#parlay-calc-btn').addEventListener('click', runParlayCalc);

// ---- 5. 模型回测 ----
function buildCalibrationSvg(bins) {
  const w = 520;
  const h = 240;
  const pad = { l: 42, r: 16, t: 24, b: 34 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  const groupW = plotW / Math.max(1, bins.length);

  const bars = bins
    .map((b, i) => {
      const gx = pad.l + i * groupW;
      const bw = Math.min(18, groupW * 0.34);
      const hPred = b.avgPred * plotH;
      const hHit = b.hitRate * plotH;
      const label = `${Math.round(b.from * 100)}-${Math.min(100, Math.round(b.to * 100))}%`;
      return `
        <rect x="${(gx + groupW * 0.14).toFixed(1)}" y="${(pad.t + plotH - hPred).toFixed(1)}" width="${bw.toFixed(1)}" height="${hPred.toFixed(1)}" fill="#38bdf8" rx="2" />
        <rect x="${(gx + groupW * 0.14 + bw + 3).toFixed(1)}" y="${(pad.t + plotH - hHit).toFixed(1)}" width="${bw.toFixed(1)}" height="${hHit.toFixed(1)}" fill="#22c55e" rx="2" />
        <text x="${(gx + groupW * 0.5).toFixed(1)}" y="${h - 10}" fill="#8b9bb0" font-size="10" text-anchor="middle">${label}</text>
      `;
    })
    .join('');

  const gridLines = [0.25, 0.5, 0.75, 1].map((v) => {
    const y = pad.t + plotH * (1 - v);
    return `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#253445" stroke-dasharray="3,3" />
      <text x="${pad.l - 6}" y="${y + 3}" fill="#8b9bb0" font-size="10" text-anchor="end">${Math.round(v * 100)}%</text>`;
  }).join('');

  return `<svg class="svg-chart" viewBox="0 0 ${w} ${h}">
    ${gridLines}
    <line x1="${pad.l}" y1="${pad.t + plotH}" x2="${w - pad.r}" y2="${pad.t + plotH}" stroke="#475569" />
    ${bars}
    <rect x="${w - 140}" y="6" width="10" height="10" fill="#38bdf8" rx="2" />
    <text x="${w - 126}" y="15" fill="#e6edf3" font-size="11">平均预测</text>
    <rect x="${w - 72}" y="6" width="10" height="10" fill="#22c55e" rx="2" />
    <text x="${w - 58}" y="15" fill="#e6edf3" font-size="11">实际命中</text>
  </svg>`;
}

function buildPnlSvg(parlaySim) {
  const w = 780;
  const h = 250;
  const pad = { l: 48, r: 18, t: 26, b: 30 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  const colors = { safe: '#22c55e', balanced: '#38bdf8', aggressive: '#f59e0b' };

  const allVals = parlaySim.flatMap((s) => s.series.map((pt) => pt.cum));
  const minV = Math.min(0, ...allVals);
  const maxV = Math.max(1, ...allVals);
  const span = Math.max(1e-6, maxV - minV);
  const yOf = (v) => pad.t + plotH * (1 - (v - minV) / span);
  const yZero = yOf(0);

  const lines = parlaySim
    .filter((s) => s.series.length > 0)
    .map((s) => {
      const pts = s.series
        .map((pt, i) => {
          const x = pad.l + (s.series.length === 1 ? plotW / 2 : (i / (s.series.length - 1)) * plotW);
          return `${x.toFixed(1)},${yOf(pt.cum).toFixed(1)}`;
        })
        .join(' ');
      return `<polyline fill="none" stroke="${colors[s.key] ?? '#e6edf3'}" stroke-width="2.2" points="${pts}" />`;
    })
    .join('');

  const legend = parlaySim
    .map((s, idx) => {
      const lx = pad.l + idx * 120;
      return `<rect x="${lx}" y="6" width="12" height="4" fill="${colors[s.key] ?? '#e6edf3'}" />
        <text x="${lx + 16}" y="12" fill="#e6edf3" font-size="11">${esc(s.label)} (${s.series.length ? `${s.series[s.series.length - 1].cum >= 0 ? '+' : ''}${s.series[s.series.length - 1].cum.toFixed(1)}` : '0'})</text>`;
    })
    .join('');

  return `<svg class="svg-chart" viewBox="0 0 ${w} ${h}">
    <line x1="${pad.l}" y1="${yZero.toFixed(1)}" x2="${w - pad.r}" y2="${yZero.toFixed(1)}" stroke="#64748b" stroke-dasharray="4,3" />
    <text x="${pad.l - 6}" y="${yZero.toFixed(1)}" fill="#8b9bb0" font-size="10" text-anchor="end">0</text>
    <text x="${pad.l - 6}" y="${pad.t + 8}" fill="#8b9bb0" font-size="10" text-anchor="end">${maxV.toFixed(1)}</text>
    <text x="${pad.l - 6}" y="${pad.t + plotH}" fill="#8b9bb0" font-size="10" text-anchor="end">${minV.toFixed(1)}</text>
    ${lines}
    ${legend}
  </svg>`;
}

$('#bt-run').addEventListener('click', async () => {
  const btn = $('#bt-run');
  btn.disabled = true;
  $('#bt-loading').classList.remove('hidden');
  try {
    const bt = await apiGet('/api/backtest');
    state.btLoaded = true;
    $('#bt-result').classList.remove('hidden');

    const cal = bt.calibration;
    $('#bt-summary').innerHTML = `
      <div class="kv-box"><div class="k">训练赛季</div><div class="v">${esc(bt.trainSeason)}（${bt.trainMatches} 场）</div></div>
      <div class="kv-box"><div class="k">样本外测试</div><div class="v">${esc(bt.testSeason)}（${bt.testMatches} 场）</div></div>
      <div class="kv-box"><div class="k">校准权重</div><div class="v">${cal ? `Elo ${numFmt(cal.params.eloWeight)} / 市场 ${numFmt(cal.params.marketWeight)}` : '默认权重'}</div></div>
      <div class="kv-box"><div class="k">耗时</div><div class="v">${(bt.elapsedMs / 1000).toFixed(2)} 秒</div></div>
    `;

    $('#bt-quality').innerHTML = `
      <h3 style="margin:0 0 10px;font-size:1rem;">1X2 概率质量对比</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>模型</th><th>LogLoss↓</th><th>Brier↓</th><th>准确率↑</th></tr></thead>
        <tbody>${bt.quality
          .map(
            (q) => `<tr><td>${esc(q.model)}</td><td>${q.logLoss.toFixed(4)}</td><td>${q.brier.toFixed(4)}</td><td>${pct(q.accuracy)}</td></tr>`,
          )
          .join('')}</tbody>
      </table></div>
    `;

    $('#bt-calib-chart').innerHTML = `
      <h3 style="margin:0 0 8px;font-size:1rem;">概率校准图（预测区间 vs 实际命中）</h3>
      ${buildCalibrationSvg(bt.calibrationBins)}
    `;

    $('#bt-parlay-table').innerHTML = `
      <h3 style="margin:0 0 10px;font-size:1rem;">串关模拟（每比赛日每风格 Top 1，平注 1 单位）</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>风格</th><th>串数</th><th>预测命中率</th><th>实际命中率</th><th>ROI ± 95%CI</th></tr></thead>
        <tbody>${bt.parlaySim
          .map((s) => {
            const cls = s.roi >= 0 ? 'pos' : 'neg';
            return `<tr>
              <td>${esc(s.label)}</td>
              <td>${s.n}</td>
              <td>${pct(s.predictedHit)}</td>
              <td>${pct(s.actualHit)}</td>
              <td class="${cls}">${s.roi >= 0 ? '+' : ''}${(s.roi * 100).toFixed(1)}% ± ${(s.ci95 * 100).toFixed(1)}%</td>
            </tr>`;
          })
          .join('')}</tbody>
      </table></div>
    `;

    $('#bt-pnl-chart').innerHTML = `
      <h3 style="margin:0 0 8px;font-size:1rem;">串关累计盈亏曲线（单位：注）</h3>
      ${buildPnlSvg(bt.parlaySim)}
    `;

    $('#bt-value-legs').innerHTML = `
      <h3 style="margin:0 0 10px;font-size:1rem;">价值单腿表现（模型 EV &gt; 3%）</h3>
      ${
        bt.valueLegs.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>盘口</th><th>样本数</th><th>命中率</th><th>ROI</th></tr></thead>
              <tbody>${bt.valueLegs
                .map(
                  (v) => `<tr>
                    <td>${esc(v.label)}</td>
                    <td>${v.n}</td>
                    <td>${pct(v.hitRate)}</td>
                    <td class="${v.roi >= 0 ? 'pos' : 'neg'}">${v.roi >= 0 ? '+' : ''}${(v.roi * 100).toFixed(1)}%</td>
                  </tr>`,
                )
                .join('')}</tbody>
            </table></div>`
          : '<p class="muted">暂无达到 EV &gt; 3% 的价值单腿。</p>'
      }
    `;
  } catch (e) {
    showToast(e.message);
  } finally {
    $('#bt-loading').classList.add('hidden');
    btn.disabled = false;
  }
});

// ---- Boot ----
const initialHash = location.hash.replace(/^#/, '');
if (VALID_TABS.has(initialHash)) switchTab(initialHash, false);
pollStatus();
