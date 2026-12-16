(() => {
  const $ = s => document.querySelector(s);
  const cache = {};
  const load = async f => (cache[f] ??= fetch('data/' + f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f); return r.json(); }));
  const S = { st: null, county: null, data: null, prev: null, rows: [], tab: 'all' };

  const fmt$ = v => v == null ? '—' : (v === 0 ? '$0' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }));
  const moopNum = m => { if (!m) return null; const n = parseFloat(String(m).replace(/[$,]/g, '')); return isNaN(n) ? null : n; };
  const starOf = p => p.cat === 'PDP' ? p.starD : p.star;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const REQUEST_URL = 'https://affordablecareagents.com/request-a-call/';
  const requestUrl = p => REQUEST_URL + '?' + new URLSearchParams({ plan_id: p.id.replace(/_/g, '-'), plan_name: p.name || '', zip: S.zip || '', county: S.county || '', state: S.st || '' }).toString();
  const mgovPlan = id => { const [c, p, s] = id.split('_'); return `https://www.medicare.gov/plan-compare/#/plan-details/2027-${c}-${p}-${s}?year=2027&lang=en`; };
  const TABS = [
    ['all', 'All plans', () => true],
    ['mapd', 'MA-PD', p => p.cat === 'MA-PD'],
    ['ma', 'MA only (no Part D)', p => p.cat === 'MA'],
    ['snp', 'Special Needs', p => p.cat === 'SNP'],
    ['pdp', 'Part D (PDP)', p => p.cat === 'PDP'],
    ['cost', 'Cost', p => p.cat === 'Cost'],
  ];

  const msg = (t, err) => { const m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (err ? ' err' : ''); };

  load('meta.json').then(m => {
    S.meta = m;
    $('#meta-pill').textContent = 'data updated ' + m.cms_updated;
    $('#meta-src').textContent = `release ${m.release}, data last updated ${m.cms_updated}`;
    $('#meta-check').textContent = 'last checked against CMS ' + m.checked;
    $('#hero-checked').textContent = m.checked;
    const n = v => v == null ? null : Number(v).toLocaleString('en-US');
    if (m.plan_state_records) $('#st-plans').textContent = n(m.plan_state_records);
    if (m.zips) $('#st-zips').textContent = n(m.zips);
    if (m.states) $('#st-states').textContent = m.states;
    if (m.release) $('#st-rel').textContent = m.release;
  }).catch(() => {});

  document.querySelectorAll('.try-z').forEach(b => b.onclick = () => { $('#zip').value = b.dataset.z; $('#zip-form').requestSubmit(); });

  // State / county browse
  load('counties.json').then(idx => {
    S.idx = idx;
    const sel = $('#state');
    Object.entries(idx).sort((a, b) => a[1].name.localeCompare(b[1].name))
      .forEach(([k, v]) => sel.add(new Option(`${v.name} (${k})`, k)));
  });
  $('#state').addEventListener('change', e => {
    const st = e.target.value, c = $('#county');
    c.innerHTML = '<option value="">County</option>';
    c.disabled = !st;
    if (st) S.idx[st].counties.forEach(n => c.add(new Option(n, n)));
  });
  $('#county').addEventListener('change', e => {
    if (!e.target.value) return;
    $('#county-chips').hidden = true; $('#zip').value = '';
    show($('#state').value, e.target.value, null);
  });

  $('#zip-form').addEventListener('submit', async e => {
    e.preventDefault();
    const z = $('#zip').value.trim();
    if (!/^\d{5}$/.test(z)) return msg('Enter a 5-digit ZIP code.', true);
    msg('Looking up ' + z + '…');
    const zips = await load('zips.json');
    const hit = zips[z];
    const chips = $('#county-chips');
    if (!hit) { chips.hidden = true; return msg(`ZIP ${z} isn't in the Census ZIP-to-county file (often a PO-box or business-only ZIP). Browse by state and county instead.`, true); }
    msg('');
    if (hit.length > 1) {
      chips.hidden = false;
      chips.innerHTML = `<span class="lbl">ZIP ${z} spans ${hit.length} counties. Pick the beneficiary's county:</span>` +
        hit.map((h, i) => `<button class="chip" data-i="${i}" aria-pressed="${i === 0}" data-testid="chip-county-${i}">${esc(h[1])}, ${h[0]}<small>${h[2]}% of ZIP</small></button>`).join('');
      chips.querySelectorAll('.chip').forEach(b => b.onclick = () => {
        chips.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === b));
        const h = hit[+b.dataset.i]; show(h[0], h[1], z, h[3]);
      });
    } else chips.hidden = true;
    show(hit[0][0], hit[0][1], z, hit[0][3]);
  });

  async function show(st, county, zip, matched = 1) {
    $('#results').hidden = false;
    $('#plans tbody').innerHTML = '<tr><td colspan="7"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></td></tr>';
    let data, prev;
    try { [data, prev] = await Promise.all([load(st + '.json'), load('prev_' + st + '.json').catch(() => null)]); }
    catch { return msg('Could not load CMS data for ' + st + '.', true); }
    S.st = st; S.county = county; S.data = data; S.prev = prev; S.zip = zip;
    const ids = [...(matched ? (data.counties[county] || []) : []), ...data.statewide];
    const prevIds = prev ? new Set([...(prev.counties[county] || []), ...prev.statewide]) : new Set();
    S.prevIds = prevIds;
    S.rows = ids.map(id => ({ ...data.plans[id], isNew: prev ? !prevIds.has(id) : false, prior: prev && prevIds.has(id) ? prev.plans[id] : null }));
    $('#area-eyebrow').textContent = zip ? `ZIP ${zip}` : 'County search';
    $('#area-title').textContent = `${county}${/County|Parish|Borough|city/i.test(county) ? '' : (st === 'LA' ? ' Parish' : ' County')}, ${data.name}`;
    $('#mgov-link').href = 'https://www.medicare.gov/plan-compare/#/?year=2027&lang=en';
    const carriers = [...new Set(S.rows.map(r => r.parent))].sort();
    const cs = $('#carrier'); cs.innerHTML = '<option value="">All carriers (' + carriers.length + ')</option>';
    carriers.forEach(c => cs.add(new Option(c, c)));
    if (!matched || !(data.counties[county] || []).length) msg(`CMS lists no Medicare Advantage plans in ${county}, ${st} for 2027. Stand-alone Part D plans below are statewide.`);
    else if (!zip) msg('');
    S.tab = 'all';
    kpis(); tabs(); render(); medigap(); changes();
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }


  // Medicare Supplement (Medigap): standardized plan benefits from CMS/Medicare.gov "Compare Medigap Plan Benefits"
  const MG_PLANS = ['A', 'B', 'C', 'D', 'F', 'G', 'K', 'L', 'M', 'N'];
  const Y = '100%', X = '';
  const MG_ROWS = [
    ['Part A coinsurance + 365 extra hospital days', [Y, Y, Y, Y, Y, Y, Y, Y, Y, Y]],
    ['Part B coinsurance or copayment', [Y, Y, Y, Y, Y, Y, '50%', '75%', Y, Y + '*']],
    ['Blood (first 3 pints)', [Y, Y, Y, Y, Y, Y, '50%', '75%', Y, Y]],
    ['Part A hospice coinsurance', [Y, Y, Y, Y, Y, Y, '50%', '75%', Y, Y]],
    ['Skilled nursing facility coinsurance', [X, X, Y, Y, Y, Y, '50%', '75%', Y, Y]],
    ['Part A deductible', [X, Y, Y, Y, Y, Y, '50%', '75%', '50%', Y]],
    ['Part B deductible ($292 in 2027)', [X, X, Y, X, Y, X, X, X, X, X]],
    ['Part B excess charge', [X, X, X, X, Y, Y, X, X, X, X]],
    ['Foreign travel emergency', [X, X, '80%', '80%', '80%', '80%', X, X, '80%', '80%']],
    ['2027 out-of-pocket limit', ['—', '—', '—', '—', '—', '—', '$8,360', '$4,180', '—', '—']],
  ];
  const MG_STATE = {
    MA: 'Massachusetts uses its own standardized Medigap plans (Core and Supplement 1A), not the lettered plans below.',
    MN: 'Minnesota uses its own standardized Medigap plans (Basic and Extended Basic), not the lettered plans below.',
    WI: 'Wisconsin uses its own standardized Medigap plans (Basic plus optional riders), not the lettered plans below.',
  };
  const MGOV_MEDIGAP = 'https://www.medicare.gov/medigap-supplemental-insurance-plans/';
  const mgCell = v => v === Y ? '<span class="mg-y" aria-label="Covers 100%">✓</span>' : (v === '' || v === '—') ? '<span class="mg-n" aria-label="Not covered">—</span>' : `<span class="mg-p">${esc(v)}</span>`;
  function medigap() {
    const st = S.st, name = S.data?.name || st;
    const req = letter => REQUEST_URL + '?' + new URLSearchParams({ plan_id: 'MEDIGAP' + (letter ? '-' + letter : ''), plan_name: letter ? `Medicare Supplement Plan ${letter}` : 'Medicare Supplement (Medigap) quote', zip: S.zip || '', county: S.county || '', state: st || '' }).toString();
    const note = MG_STATE[st] ? `<div class="mg-alert">${esc(MG_STATE[st])} Ask a specialist or check Medicare.gov for ${esc(name)} options.</div>` : '';
    $('#medigap').innerHTML = `
      <div class="mg-head">
        <div><div class="eyebrow">Medicare Supplement · ${esc(name)}</div>
        <h3 id="medigap-h">Medigap plans</h3>
        <p class="sub">Medigap plans are sold by private insurers and regulated by each state, so CMS doesn't publish them in the landscape file. Benefits are standardized by plan letter (below); only the premium differs by insurer, age and ZIP.</p></div>
        <div class="mg-cta">
          <a class="btn primary" href="${req('')}" target="_blank" rel="noopener" data-testid="link-medigap-request">Get Medigap quotes: connect with a specialist ↗</a>
          <a class="btn ghost" href="${MGOV_MEDIGAP}" target="_blank" rel="noopener" data-testid="link-medigap-mgov">See insurers on Medicare.gov ↗</a>
        </div>
      </div>
      ${note}
      <div class="table-wrap mg-wrap"><table class="mg-table">
        <thead><tr><th>Benefit</th>${MG_PLANS.map(l => `<th class="num">Plan ${l}${l === 'C' || l === 'F' ? '<sup>†</sup>' : ''}</th>`).join('')}</tr></thead>
        <tbody>${MG_ROWS.map(([b, v]) => `<tr><td>${esc(b)}</td>${v.map(x => `<td class="num">${mgCell(x)}</td>`).join('')}</tr>`).join('')}
        <tr class="mg-actions"><td>Quote this plan</td>${MG_PLANS.map(l => `<td class="num"><a class="go" href="${req(l)}" target="_blank" rel="noopener" data-testid="link-medigap-${l}">Plan ${l}</a></td>`).join('')}</tr></tbody>
      </table></div>
      <p class="mg-fn">† Plans C and F can only be bought by people first eligible for Medicare before January 1, 2020. * Plan N may charge up to $20 for some office visits and up to $50 for ER visits that don't lead to admission. High-deductible F and G (in some states) pay after $3,050 in 2027 costs. K and L pay 100% after the yearly limit and Part B deductible. Source: <a href="https://www.medicare.gov/health-drug-plans/medigap/basics/compare-plan-benefits" target="_blank" rel="noopener">Medicare.gov, Compare Medigap Plan Benefits</a>.</p>`;
  }

  const ic = d => `<svg viewBox="0 0 24 24" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
  const KICON = [
    ic('M4 6h16M4 12h16M4 18h10'), ic('M12 3l8 4v5c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V7l8-4z'), ic('M9 3h6v4l3 3v11H6V10l3-3V3z'),
    ic('M3 21V9l9-6 9 6v12M9 21v-6h6v6'), ic('M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6'), ic('M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z'),
  ];
  const hue = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const avatar = p => { const w = (p.parent || p.org || '').replace(/[^A-Za-z ]/g, '').trim().split(/\s+/).filter(Boolean); if (!w.length) w.push('?'); const t = (w[0][0] + (w[1] ? w[1][0] : (w[0][1] || ''))).toUpperCase(); return `<span class="av" style="--h:${hue(p.parent || '')}" aria-hidden="true">${esc(t)}</span>`; };

  function kpis() {
    const r = S.rows, ma = r.filter(p => p.cat !== 'PDP');
    const zero = ma.filter(p => p.prem === 0).length;
    const st = ma.map(starOf).filter(v => typeof v === 'number');
    const avg = st.length ? (st.reduce((a, b) => a + b, 0) / st.length).toFixed(1) : '—';
    const carriers = new Set(r.map(p => p.parent)).size;
    const nw = r.filter(p => p.isNew).length;
    $('#kpis').innerHTML = [
      [r.length, 'Total plans'], [ma.length, 'Medicare Advantage & SNP'], [r.length - ma.length, 'Stand-alone Part D'],
      [carriers, 'Parent organizations'], [zero, '$0-premium MA plans'], [nw, 'New IDs vs 2026'],
    ].map(([v, k], i) => `<div class="kpi k${i}" data-testid="kpi-${i}"><span class="kpi-ic" aria-hidden="true">${KICON[i]}</span><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
    $('#kpis').title = 'Average overall star rating (MA): ' + avg;
  }

  function tabs() {
    $('#tabs').innerHTML = TABS.map(([k, l, f]) => {
      const n = S.rows.filter(f).length;
      return n || k === 'all' ? `<button class="tab" role="tab" aria-selected="${S.tab === k}" data-k="${k}" data-testid="tab-${k}">${l}<span class="n">${n}</span></button>` : '';
    }).join('');
    $('#tabs').querySelectorAll('.tab').forEach(b => b.onclick = () => { S.tab = b.dataset.k; tabs(); render(); });
  }

  function filtered() {
    const q = $('#q').value.trim().toLowerCase(), car = $('#carrier').value, snp = $('#snp').value,
      ms = parseFloat($('#minstar').value), zero = $('#zero').checked, nw = $('#newonly').checked,
      hotc = $('#hasotc').checked, hflex = $('#hasflex').checked, hgb = $('#hasgb').checked;
    const tf = TABS.find(t => t[0] === S.tab)[2];
    let r = S.rows.filter(p => tf(p)
      && (!q || (p.name + ' ' + p.org + ' ' + p.parent + ' ' + p.id).toLowerCase().includes(q))
      && (!car || p.parent === car)
      && (!snp || (snp === 'none' ? !p.snp : p.snp === snp))
      && (isNaN(ms) || (typeof starOf(p) === 'number' && starOf(p) >= ms))
      && (!zero || p.prem === 0) && (!nw || p.isNew)
      && (!hotc || p.b?.otc) && (!hflex || flexX(p.b || {}).length) && (!hgb || p.b?.gb));
    const so = $('#sort').value, big = 1e9;
    const key = {
      carrier: p => p.parent + '|' + p.name, name: p => p.name,
      prem: p => p.prem ?? big, moop: p => moopNum(p.moop) ?? big, star: p => -(typeof starOf(p) === 'number' ? starOf(p) : -1),
      otc: p => -otcYear(p), flex: p => -flexYear(p), dental: p => -dentalMax(p.b?.den), gb: p => -(p.b?.gb || 0),
    }[so];
    r.sort((a, b) => { const x = key(a), y = key(b); return typeof x === 'string' ? x.localeCompare(y) : x - y; });
    return r;
  }

  function delta(now, before) {
    if (now == null || before == null || now === before) return '';
    const d = now - before;
    return `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${fmt$(Math.abs(Math.round(d * 100) / 100))} vs 2026</span>`;
  }
  function starCell(p) {
    const v = starOf(p);
    if (typeof v === 'number') {
      const pr = p.prior && typeof p.prior[4] === 'number' ? p.prior[4] : null;
      const d = pr != null && pr !== v ? `<span class="delta ${v > pr ? 'down' : 'up'}">${v > pr ? '▲' : '▼'} from ${pr}</span>` : '';
      return `<span class="starbar" style="--v:${v / 5 * 100}%" aria-hidden="true"></span><span class="sv">${v.toFixed(1)}</span>${d}`;
    }
    return `<span class="b mute">${esc(v || 'Not rated')}</span>`;
  }
  function badges(p) {
    const b = [];
    if (p.isNew) b.push('<span class="b new">New ID for 2027</span>');
    if (p.snp) b.push(`<span class="b snp">${p.snp === 'Dual-Eligible' ? 'D-SNP' : p.snp === 'Institutional' ? 'I-SNP' : p.snp.startsWith('Chronic') ? 'C-SNP' : esc(p.snp)}</span>`);
    if (p.cat === 'MA') b.push('<span class="b mute">No Part D</span>');
    if (p.sanction === 'Yes') b.push('<span class="b bad">Under CMS sanction</span>');
    if (p.cap === 'Yes') b.push('<span class="b warn">Enrollment cap</span>');
    if (p.zero === 'Yes') b.push('<span class="b snp">$0 cost-share D-SNP</span>');
    return b.length ? `<div class="badges">${b.join('')}</div>` : '';
  }


  // ---- Extra benefits from the CMS PBP Benefits file (p.b) ----
  const PERS = { '1': '/3 yrs', '2': '/2 yrs', '3': '/yr', '4': '/6 mo', '5': '/qtr', '6': '', '7': '/mo' };
  const PERL = { '1': 'every 3 years', '2': 'every 2 years', '3': 'per year', '4': 'every 6 months', '5': 'per quarter', '6': 'per benefit period', '7': 'per month' };
  const YR = { '1': 1 / 3, '2': .5, '3': 1, '4': 2, '5': 4, '6': 1, '7': 12 };
  const amt = (a, per) => fmt$(Math.round(a * 100) / 100) + (PERS[per] ?? '');
  const yearly = (a, per) => a ? a * (YR[per] ?? 1) : 0;
  // OTC wallet and flex/extra cards are kept apart: 'up' items are the same OTC money opened to more categories
  // for members who qualify; only genuinely separate money counts as a flex card.
  const otcPlus = b => (b.pk || []).filter(k => !k.up && k.otc && k.pre.length);
  const upgrade = b => (b.flex || []).find(g => g.up) || (b.pk || []).find(k => k.up);
  const flexX = b => [...(b.flex || []).filter(g => !g.up).map(g => ({ ...g, elig: g.ss ? ['qualifying condition'] : [] })),
    ...(b.food ? [{ n: 'Healthy food allowance', amt: b.food.amt, per: b.food.per, cats: ['groceries/healthy food'], m: [], elig: ['qualifying condition'] }] : []),
    ...(b.pk || []).filter(k => !k.up && !(k.otc && k.pre.length)).map(k => ({ ...k, n: pkName(k), elig: [...(k.t === 'SSBCI' ? ['qualifying condition'] : []), ...k.pre] }))]
    .sort((x, y) => yearly(y.amt, y.per) - yearly(x.amt, x.per));
  const pkName = k => /^(ssbci|uf)?\s*(pkg|package)?\s*\d*$/i.test(k.n.trim()) || !k.n ? (k.pre.includes('High Value PCP') ? 'High Value PCP wallet' : k.t === 'SSBCI' ? 'Chronic-condition allowance' : 'Targeted allowance') : k.n;
  const eligTxt = e => e.length ? 'Needs ' + e.join(' + ') : '';
  const otcYear = p => { const o = p.b?.otc; return o?.amt ? yearly(o.amt, o.per) : 0; };
  const flexYear = p => { const g = flexX(p.b || {})[0]; return g ? yearly(g.amt, g.per) : 0; };
  const dentalMax = d => d ? Math.max(d.cma ? yearly(d.cma, d.cmp) : 0, d.pva ? yearly(d.pva, d.pvp) : 0) : 0;
  const tierTxt = t => t[2] || t[3];
  const catList = cats => cats.length > 3 ? cats.slice(0, 3).join(', ') + ` +${cats.length - 3} more` : cats.join(', ');
  function benTiles(p) {
    const b = p.b || {}, T = [], tile = (cls, k, v, sub, title) => `<div class="bt ${cls}${v ? '' : ' off'}"${title ? ` title="${esc(title)}"` : ''}><div class="bt-k">${k}</div><div class="bt-v">${v || 'None listed'}</div>${sub ? `<div class="bt-s">${sub}</div>` : ''}</div>`;
    if (p.cat !== 'PDP') {
      const o = b.otc, op = otcPlus(b), up = upgrade(b), fx = flexX(b);
      T.push(tile('t-otc', 'OTC', o ? (o.amt ? amt(o.amt, o.per) : o.inflex ? 'On flex card' : 'Included') : '',
        o ? (op.length ? op.map(k => `<b class="plus">+${amt(k.amt, k.per)}</b> with ${esc(k.pre.join(' + '))}*`).join('<br>')
          : up && o.amt ? 'Can cover groceries & more <span class="ss">if eligible*</span>'
          : o.roll === 1 ? 'Unused amount rolls over' : (o.m || []).join(' / ')) : ''));
      const g = fx[0];
      T.push(tile('t-flex', 'Flex card', g ? amt(g.amt, g.per) : '',
        g ? esc(catList(g.cats)) + (fx.length > 1 ? ` · ${fx.length} allowances` : '') + (g.elig.length ? ` · <span class="ss">${esc(eligTxt(g.elig))}*</span>` : '')
          : up && o?.amt ? 'No separate card; OTC can expand if eligible*' : '', g ? g.n : ''));
      const d = b.den;
      T.push(tile('t-den', 'Dental', d ? (d.cma ? amt(d.cma, d.cmp) : d.pva ? amt(d.pva, d.pvp) : 'Covered') : '',
        d ? (d.cma ? 'Comprehensive' + (d.pva ? ` · ${amt(d.pva, d.pvp)} preventive` : '') : d.pva ? (d.shared ? 'Preventive + comprehensive' : 'Preventive') : (d.cm ? 'Preventive + comprehensive' : 'Preventive') + ' · no $ max listed') : ''));
      const v = b.vis;
      T.push(tile('t-vis', 'Vision', v ? (v.ewa ? amt(v.ewa, v.ewp) : v.ew ? 'Eyewear covered' : v.ex ? 'Exam only' : 'Covered') : '',
        v ? [v.ewa ? 'Eyewear' : '', v.ex ? 'Exam covered' : ''].filter(Boolean).join(' · ') : ''));
    }
    if (p.partd === 'Yes') {
      const tiers = (b.rx || []).slice(0, 3);
      T.push(tile('t-rx', 'Rx', 'Deductible ' + fmt$(p.ded),
        tiers.length ? tiers.map(t => `T${t[0]} ${esc(tierTxt(t))}`).join(' · ') : b.rxstd ? 'Standard: 25% after deductible' : 'See plan formulary'));
    } else if (p.cat !== 'PDP') T.push(tile('t-rx', 'Rx', '', 'No Part D drug coverage'));
    if (b.gb) T.push(tile('t-gb', 'Part B giveback', fmt$(b.gb) + '/mo', 'Lowers Part B premium'));
    return `<div class="bstrip">${T.join('')}</div>`;
  }
  function benDetail(p) {
    const b = p.b; if (!b) return '';
    const L = [];
    const o = b.otc, up = upgrade(b);
    if (o) L.push(['OTC', (o.amt ? `${fmt$(o.amt)} ${PERL[o.per] || ''}` : o.inflex ? 'Paid from the combined flex card below' : 'Included') + (o.m?.length ? ` · via ${o.m.join(', ').toLowerCase()}` : '') + (o.roll === 1 ? ' · unused amount rolls over' : o.roll === 0 ? ' · no rollover' : '')
      + (up && o.amt ? ` · <span class="ss">if eligible, the same ${fmt$(o.amt)} can also be used for ${esc(up.cats.filter(c => c !== 'OTC items').join(', '))}*</span> (no extra money)` : '')]);
    otcPlus(b).forEach(k => L.push([esc(pkName(k)), `<b class="plus">+${fmt$(k.amt)} ${PERL[k.per] || ''}</b> extra for ${esc(k.cats.join(', '))} · <span class="ss">${esc(eligTxt([...(k.t === 'SSBCI' ? ['qualifying condition'] : []), ...k.pre]))}*</span>`, 1]));
    flexX(b).forEach(g => L.push([esc(g.n), `${fmt$(g.amt)} ${PERL[g.per] || ''} for ${esc(g.cats.join(', '))}${g.m?.length ? ` · via ${g.m.join(', ').toLowerCase()}` : ''}${g.elig.length ? ` · <span class="ss">${esc(eligTxt(g.elig))}*</span>` : ''}`, g.elig.length]));
    if (b.gb) L.push(['Part B giveback', `Lowers the Part B premium by up to ${fmt$(b.gb)}/month`]);
    const d = b.den;
    L.push(['Dental', d ? [d.pv ? 'Preventive covered' : '', d.cm ? 'Comprehensive covered' : '', d.pva ? `${d.shared ? 'combined' : 'preventive'} max ${fmt$(d.pva)} ${PERL[d.pvp] || ''}` : '', d.cma ? `comprehensive max ${fmt$(d.cma)} ${PERL[d.cmp] || ''}` : '', !d.pva && !d.cma ? 'no dollar max in CMS file' : ''].filter(Boolean).join(' · ') : 'No supplemental dental listed']);
    const v = b.vis;
    L.push(['Vision', v ? [v.ex ? 'Routine eye exam covered' : '', v.ewa ? `eyewear up to ${fmt$(v.ewa)} ${PERL[v.ewp] || ''}` : v.ew ? 'eyewear covered' : ''].filter(Boolean).join(' · ') : 'No supplemental vision listed']);
    let rx = '';
    if (p.partd === 'Yes') {
      rx = b.rx?.length ? `<table class="rxt"><thead><tr><th>Tier</th><th>Drug tier</th><th class="num">30-day retail</th></tr></thead><tbody>${b.rx.map(t => `<tr><td>${t[0]}</td><td>${esc(t[1])}</td><td class="num">${esc(t[2] || t[3])}${!t[2] && t[3] ? ' <small>preferred</small>' : ''}</td></tr>`).join('')}</tbody></table>`
        : `<p class="porg">${b.rxstd ? 'Standard Part D design: 25% coinsurance after the deductible.' : 'Tier cost sharing not listed in the CMS file. Check the plan formulary.'}</p>`;
      rx = `<h4 class="dh">Prescription drugs · deductible ${fmt$(p.ded)}</h4>` + rx;
    }
    const hasSS = L.some(x => x[2]);
    return `<h4 class="dh">Extra benefits</h4><dl class="kv ben">${L.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${rx}
      <p class="porg fine">${hasSS ? '*Special Supplemental Benefits for the Chronically Ill (SSBCI) and similar targeted benefits: only members who meet the condition shown (for example a qualifying chronic condition or choosing a High Value PCP) get these. ' : ''}From the CMS PBP Benefits ${esc(S.meta?.pbp?.files_dated ? 'file dated ' + S.meta.pbp.files_dated : '2027 file')}. Confirm amounts with the carrier's Summary of Benefits before quoting.</p>`;
  }

  function render() {
    const r = filtered();
    S.view = r;
    $('#count-line').textContent = `Showing ${r.length} of ${S.rows.length} plans · click a row for full CMS details`;
    $('#plans tbody').innerHTML = r.length ? r.map((p, i) => `
      <tr data-i="${i}" data-testid="row-plan-${p.id}" tabindex="0">
        <td><div class="pcell">${avatar(p)}<div><div class="pname">${esc(p.name)}</div><div class="porg">${esc(p.org)} · ${esc(p.parent)}</div><div class="pid">${p.id.replace(/_/g, '-')}</div>${badges(p)}</div></div></td>
        <td data-l="Type"><span class="type">${esc(p.type)}</span></td>
        <td class="num" data-l="Premium">${p.prem === 0 ? '<span class="zero">$0</span>' : `<span class="prem">${fmt$(p.prem)}</span>`}${p.prior ? delta(p.prem, p.prior[3]) : ''}</td>
        <td class="num" data-l="Part D deductible">${p.partd === 'Yes' ? fmt$(p.ded) : '—'}</td>
        <td class="num" data-l="MOOP">${esc(p.moop ? p.moop.replace(/\.00$/, '') : '—')}</td>
        <td class="num stars" data-l="Stars">${starCell(p)}</td>
        <td class="num">${p.cat === 'PDP' ? `<button type="button" class="go" data-testid="link-plan-${p.id}">See options</button>` : `<a class="go" href="${requestUrl(p)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" data-testid="link-plan-${p.id}">Get benefits ↗</a>`}</td>
      </tr>
      <tr class="ben-row" data-i="${i}" data-testid="row-benefits-${p.id}"><td colspan="7">${benTiles(p)}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No plans match these filters.</div></td></tr>';
    $('#plans tbody').querySelectorAll('tr[data-i]').forEach(tr => {
      const open = () => drawer(S.view[+tr.dataset.i]);
      tr.onclick = open; if (tr.classList.contains('ben-row')) return; tr.onkeydown = e => { if (e.key === 'Enter') open(); };
    });
  }
  ['#q', '#carrier', '#snp', '#minstar', '#zero', '#newonly', '#hasotc', '#hasflex', '#hasgb', '#sort'].forEach(s => $(s).addEventListener('input', render));

  function changes() {
    const el = $('#changes');
    if (!S.prev) { el.innerHTML = ''; return; }
    const cur = new Set(S.rows.map(r => r.id));
    const gone = [...S.prevIds].filter(id => !cur.has(id)).map(id => ({ id, p: S.prev.plans[id] })).filter(x => x.p);
    const nw = S.rows.filter(r => r.isNew);
    const prem = S.rows.filter(r => r.prior && r.prem != null && r.prior[3] != null && r.prem !== r.prior[3]);
    const li = (t) => t.length ? t.join('') : '<li>None</li>';
    el.innerHTML = `<h3>What changed since 2026</h3>
      <p class="sub">Compared by CMS contract-plan-segment ID against the CY2026 Landscape file. A plan "not returning" may have been renumbered or consolidated into a new ID, so check the CMS crosswalk before telling a member their plan ended.</p>
      <div class="change-grid">
        <div class="change-card" data-testid="card-new"><h4>New plan IDs for 2027 (${nw.length})</h4><ul>${li(nw.map(r => `<li><b>${esc(r.name)}</b> <span class="pid">${r.id.replace(/_/g, '-')}</span><br><span class="porg">${esc(r.org)} · ${fmt$(r.prem)}/mo</span></li>`))}</ul></div>
        <div class="change-card" data-testid="card-gone"><h4>2026 plan IDs not in 2027 file (${gone.length})</h4><ul>${li(gone.map(({ id, p }) => `<li><b>${esc(p[0])}</b> <span class="pid">${id.replace(/_/g, '-')}</span><br><span class="porg">${esc(p[1])} · ${esc(p[2])}</span></li>`))}</ul></div>
        <div class="change-card" data-testid="card-prem" style="grid-column:1/-1"><h4>Premium changes on returning plans (${prem.length})</h4><ul>${li(prem.sort((a, b) => (b.prem - b.prior[3]) - (a.prem - a.prior[3])).map(r => `<li><b>${esc(r.name)}</b> <span class="pid">${r.id.replace(/_/g, '-')}</span> · ${fmt$(r.prior[3])} → ${fmt$(r.prem)}</li>`))}</ul></div>
      </div>`;
  }

  function drawer(p) {
    const kv = [
      ['Plan ID', p.id.replace(/_/g, '-')], ['Category', p.cat], ['Plan type', p.type], ['Parent organization', p.parent],
      ['Marketing name', p.org], ['Legal contract name', p.contract], ['Monthly premium (C + D)', fmt$(p.prem)],
      ['Part C premium', fmt$(p.pcprem)], ['Part D total premium', fmt$(p.pdprem)], ['Part D coverage', p.partd],
      ['Drug benefit', p.drugcat || '—'], ['Part D deductible', p.partd === 'Yes' ? fmt$(p.ded) : '—'],
      ['LIS beneficiary premium', fmt$(p.lisprem)], ['In-network MOOP', p.moop || '—'],
      ['Overall star rating', p.star ?? '—'], ['Part C star rating', p.starC ?? '—'], ['Part D star rating', p.starD ?? '—'],
      ['SNP type', p.snp || 'Not a SNP'], ['D-SNP integration', p.dsnp || '—'], ['Enrollment capacity limit', p.cap || '—'],
      ['Under CMS sanction', p.sanction], ['2026 status', p.prior ? `Returning · 2026 premium ${fmt$(p.prior[3])}` : 'New ID for 2027'],
    ];
    $('#drawer-body').innerHTML = `<div class="eyebrow">${esc(S.county)}, ${S.st}</div><h3 id="drawer-title">${esc(p.name)}</h3><div class="porg">${esc(p.org)}</div>${badges(p)}
      ${benDetail(p)}
      <h4 class="dh">CMS landscape details</h4><dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${p.cat === 'PDP' ? `<div class="pdp-choice"><p class="pdp-q">How would you like to continue?</p>
        <div class="pdp-btns"><a class="btn primary" href="${requestUrl(p)}" target="_blank" rel="noopener" data-testid="link-drawer-request">Connect with a specialist ↗</a>
        <a class="btn ghost" href="${mgovPlan(p.id)}" target="_blank" rel="noopener" data-testid="link-drawer-mgov">Continue to Medicare.gov ↗</a></div></div>`
      : `<a class="btn primary" href="${requestUrl(p)}" target="_blank" rel="noopener" data-testid="link-drawer-request">Get full benefits: request a call ↗</a>`}
      <p class="porg" style="margin-top:14px">Source: CMS CY2027 Landscape file and PBP Benefits file, release ${esc(S.meta?.release||'202611')}. Commission and RTS status aren't part of CMS data.</p>`;
    $('#drawer').hidden = false; $('#drawer-close').focus();
  }
  const close = () => $('#drawer').hidden = true;
  $('#drawer-close').onclick = close;
  $('#drawer').addEventListener('click', e => { if (e.target.id === 'drawer') close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  $('#export').onclick = () => {
    const cols = ['id', 'cat', 'parent', 'org', 'name', 'type', 'snp', 'prem', 'pcprem', 'pdprem', 'ded', 'moop', 'star', 'starC', 'starD', 'sanction', 'isNew', 'x_otc', 'x_flex', 'x_den', 'x_vis', 'x_gb', 'x_rx'];
    const head = ['Plan ID', 'Category', 'Parent Organization', 'Marketing Name', 'Plan Name', 'Plan Type', 'SNP Type', 'Monthly Premium', 'Part C Premium', 'Part D Premium', 'Part D Deductible', 'MOOP', 'Overall Stars', 'Part C Stars', 'Part D Stars', 'Sanctioned', 'New for 2027', 'OTC', 'Flex Allowance', 'Dental Max', 'Eyewear Allowance', 'Part B Giveback', 'Rx Tiers (30-day retail)'];
    const X = p => { const b = p.b || {}, o = b.otc, d = b.den, v = b.vis;
      return { x_otc: o ? (o.amt ? amt(o.amt, o.per) : o.inflex ? 'On flex card' : 'Included') + otcPlus(b).map(k => ` +${amt(k.amt, k.per)} with ${k.pre.join(' + ')}`).join('') : '',
        x_flex: flexX(b).map(g => `${g.n}: ${amt(g.amt, g.per)} (${g.cats.join('/')})${g.elig.length ? ' [' + eligTxt(g.elig) + ']' : ''}`).join('; '),
        x_den: d ? (d.cma ? 'Comp ' + amt(d.cma, d.cmp) + (d.pva ? '; Prev ' + amt(d.pva, d.pvp) : '') : d.pva ? amt(d.pva, d.pvp) : 'Covered, no max listed') : '',
        x_vis: v ? (v.ewa ? amt(v.ewa, v.ewp) : v.ew ? 'Covered' : 'Exam only') : '', x_gb: b.gb ? fmt$(b.gb) + '/mo' : '',
        x_rx: p.partd === 'Yes' ? (b.rx || []).map(t => `T${t[0]} ${t[2] || t[3]}`).join('; ') || (b.rxstd ? 'Standard 25%' : '') : '' }; };
    const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = [head.join(','), ...S.view.map(p => { const x = X(p); return cols.map(c => q(c === 'id' ? p.id.replace(/_/g, '-') : c.startsWith('x_') ? x[c] : p[c])).join(','); })].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `CMS-2027-plans-${S.zip || ''}-${S.county.replace(/\W+/g, '-')}-${S.st}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  };
})();
