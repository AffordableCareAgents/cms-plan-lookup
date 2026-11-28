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
      ms = parseFloat($('#minstar').value), zero = $('#zero').checked, nw = $('#newonly').checked;
    const tf = TABS.find(t => t[0] === S.tab)[2];
    let r = S.rows.filter(p => tf(p)
      && (!q || (p.name + ' ' + p.org + ' ' + p.parent + ' ' + p.id).toLowerCase().includes(q))
      && (!car || p.parent === car)
      && (!snp || (snp === 'none' ? !p.snp : p.snp === snp))
      && (isNaN(ms) || (typeof starOf(p) === 'number' && starOf(p) >= ms))
      && (!zero || p.prem === 0) && (!nw || p.isNew));
    const so = $('#sort').value, big = 1e9;
    const key = {
      carrier: p => p.parent + '|' + p.name, name: p => p.name,
      prem: p => p.prem ?? big, moop: p => moopNum(p.moop) ?? big, star: p => -(typeof starOf(p) === 'number' ? starOf(p) : -1),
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
      </tr>`).join('') : '<tr><td colspan="7"><div class="empty">No plans match these filters.</div></td></tr>';
    $('#plans tbody').querySelectorAll('tr[data-i]').forEach(tr => {
      const open = () => drawer(S.view[+tr.dataset.i]);
      tr.onclick = open; tr.onkeydown = e => { if (e.key === 'Enter') open(); };
    });
  }
  ['#q', '#carrier', '#snp', '#minstar', '#zero', '#newonly', '#sort'].forEach(s => $(s).addEventListener('input', render));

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
      <dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${p.cat === 'PDP' ? `<div class="pdp-choice"><p class="pdp-q">How would you like to continue?</p>
        <div class="pdp-btns"><a class="btn primary" href="${requestUrl(p)}" target="_blank" rel="noopener" data-testid="link-drawer-request">Connect with a specialist ↗</a>
        <a class="btn ghost" href="${mgovPlan(p.id)}" target="_blank" rel="noopener" data-testid="link-drawer-mgov">Continue to Medicare.gov ↗</a></div></div>`
      : `<a class="btn primary" href="${requestUrl(p)}" target="_blank" rel="noopener" data-testid="link-drawer-request">Get full benefits: request a call ↗</a>`}
      <p class="porg" style="margin-top:14px">Source: CMS CY2027 Landscape file, release ${esc(S.meta?.release||'202611')}. Commission and RTS status aren't part of CMS data.</p>`;
    $('#drawer').hidden = false; $('#drawer-close').focus();
  }
  const close = () => $('#drawer').hidden = true;
  $('#drawer-close').onclick = close;
  $('#drawer').addEventListener('click', e => { if (e.target.id === 'drawer') close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  $('#export').onclick = () => {
    const cols = ['id', 'cat', 'parent', 'org', 'name', 'type', 'snp', 'prem', 'pcprem', 'pdprem', 'ded', 'moop', 'star', 'starC', 'starD', 'sanction', 'isNew'];
    const head = ['Plan ID', 'Category', 'Parent Organization', 'Marketing Name', 'Plan Name', 'Plan Type', 'SNP Type', 'Monthly Premium', 'Part C Premium', 'Part D Premium', 'Part D Deductible', 'MOOP', 'Overall Stars', 'Part C Stars', 'Part D Stars', 'Sanctioned', 'New for 2027'];
    const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = [head.join(','), ...S.view.map(p => cols.map(c => q(c === 'id' ? p.id.replace(/_/g, '-') : p[c])).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `CMS-2027-plans-${S.zip || ''}-${S.county.replace(/\W+/g, '-')}-${S.st}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  };
})();
