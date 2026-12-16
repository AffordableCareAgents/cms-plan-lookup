"""Extra-benefit highlights (OTC, flex allowance, dental, vision, Rx tiers, Part B giveback)
from the official CMS Plan Benefit Package (PBP) Benefits file for the plan year.

Source page: https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data/benefits-data/pbp-benefits-<year>
Only the base plan benefit is used (no optional supplemental packages, no VBID/UF groups).
"""
import csv, io, re, zipfile

PER = {'1': 'every 3 years', '2': 'every 2 years', '3': 'per year', '4': 'every 6 months', '5': 'per quarter', '7': 'per month', '6': 'per period'}
PER_SHORT = {'1': '/3 yrs', '2': '/2 yrs', '3': '/yr', '4': '/6 mo', '5': '/qtr', '7': '/mo', '6': ''}
MODE = ['Other', 'Catalog', 'Claims', 'Debit card', 'Reimbursement']  # bit positions in "01010"-style fields

CAT = [  # (prefix, label) for combined-allowance categories, most specific first
    ('13b', 'OTC items'), ('18c', 'OTC hearing aids'), ('13i1', 'groceries/healthy food'), ('13i2', 'meals'), ('13i3', 'pest control'),
    ('13i4', 'non-medical rides'), ('13i5', 'air quality'), ('13i6', 'social needs'), ('13i7', 'complementary therapies'),
    ('13i8', 'self-direction'), ('13i9', 'home modifications'), ('13i10', 'utilities/rent and living supports'), ('13i-O', 'other living supports'),
    ('13c', 'meals'), ('13a', 'acupuncture'), ('14c4', 'fitness'), ('14c8', 'home safety devices'), ('14c11', 'emergency response device'),
    ('14c', 'wellness services'), ('16', 'dental'), ('17', 'vision/eyewear'), ('18', 'hearing'), ('10b', 'transportation'), ('7b', 'chiropractic'),
    ('7f', 'podiatry'), ('4c', 'worldwide emergency'), ('19b2', None), ('19b3', None),
]

def label(code):
    for pre, lab in CAT:
        if code == pre or code.startswith(pre):
            return lab
    return None

def rows(zf, name):
    n = next(x for x in zf.namelist() if x.lower() == name.lower() + '.txt')
    for r in csv.DictReader(io.TextIOWrapper(zf.open(n), encoding='latin1', errors='replace'), delimiter='\t'):
        yield {k.strip(): (v or '').strip() for k, v in r.items() if k}

def num(v):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return None

def modes(s):
    return [MODE[i] for i, c in enumerate(s or '') if c == '1' and i < len(MODE)]

def amt(a, per):
    return {'amt': a, 'per': per} if a else None

def build(raw):
    zf = zipfile.ZipFile(io.BytesIO(raw))
    B = {}
    def get(bid):
        return B.setdefault(bid, {})

    # Combined supplemental benefit groups (the "flex" / allowance cards) + Part B giveback
    for r in rows(zf, 'pbp_Section_D'):
        b = get(r['bid_id'])
        if r.get('pbp_d_mco_pay_reduct_yn') == '1':
            g = num(r.get('pbp_d_mco_pay_reduct_amt'))
            if g: b['gb'] = g
        if r.get('pbp_d_combo_supp_ben_yn') != '1':
            continue
        for i in range(1, 6):
            a = num(r.get(f'pbp_d_combo_max_plan_ben_amt_{i}'))
            cats = [c for c in (r.get(f'pbp_d_combo_nmc_cats_{i}') or '').split(';') if c]
            ss = [c.split('|')[0] for c in (r.get(f'pbp_d_combo_19b_ssbci_nm_cats_{i}') or '').split(';') if c]
            if not (a and (cats or ss)):
                continue
            codes = [c for c in cats if c not in ('19b2', '19b3')] + ss
            labs = []
            for c in codes:
                l = label(c)
                if l and l not in labs: labs.append(l)
            g = {'n': r.get(f'pbp_d_combo_grp_name_{i}') or 'Combined allowance', 'amt': a,
                 'per': r.get(f'pbp_d_combo_max_plan_period_{i}', ''), 'cats': labs, 'm': modes(r.get(f'pbp_d_combo_mode_{i}')),
                 'ss': 1 if ss else 0, 'codes': codes}
            b.setdefault('combo', []).append(g)

    # OTC (13b)
    for r in rows(zf, 'pbp_b13_other_services'):
        if r.get('pbp_b13b_bendesc_otc') != '1':
            continue
        b = get(r['bid_id'])
        o = {'cov': 1, 'm': modes(r.get('pbp_b13b_mode'))}
        a = num(r.get('pbp_b13b_maxplan_amt'))
        if a: o.update(amt=a, per=r.get('pbp_b13b_otc_maxplan_per', ''), roll=1 if r.get('pbp_b13b_maxplan_prd_yn') == '1' else 0)
        b['otc'] = o

    # SSBCI stand-alone food/produce allowance (13i1), for chronically ill members who qualify
    for r in rows(zf, 'pbp_b13i_b19b_services_vbid_ssbci'):
        a = num(r.get('pbp_b13i_fd_maxplan_amt'))
        if a:
            get(r['bid_id'])['food'] = {'amt': a, 'per': r.get('pbp_b13i_fd_maxplan_per', '')}

    # Extra allowance packages (19b): SSBCI and MA Uniform Flexibility packages that add card money for members who
    # qualify, e.g. Aetna's Extra Supports High Value Provider (HVP) wallet for members who pick a High Value PCP.
    PRE = ['Other requirement', 'High Value PCP', 'Care management program']
    for r in rows(zf, 'pbp_b19b_model_test_vbid_uf'):
        a = num(r.get('pbp_b19b_agg_amt'))
        if not a:
            continue
        codes = [c for c in (r.get('pbp_b19b_agg_nmc_bendesc_cats') or '').split(';') if c]
        labs = []
        for c in codes:
            l = label(c)
            if l and l not in labs: labs.append(l)
        pre = [PRE[i] for i, c in enumerate(r.get('pbp_b19b_add_prereq') or '') if c == '1' and i < len(PRE)]
        if pre == ['Other requirement'] and r.get('pbp_b19b_add_prereq_d'):
            pre = [r['pbp_b19b_add_prereq_d'][:80]]
        t = 'SSBCI' if r.get('pbp_b19b_package_type') == '3' else 'UF'
        get(r['bid_id']).setdefault('pk', []).append({'n': r.get('pbp_b19b_package_name') or '', 't': t, 'amt': a,
            'per': r.get('pbp_b19b_agg_period', ''), 'cats': labs, 'otc': 1 if '13b' in codes else 0, 'pre': pre,
            'm': modes(r.get('pbp_b19b_agg_mode'))})

    # Dental (16b preventive, 16c comprehensive)
    for r in rows(zf, 'pbp_b16_dental'):
        pv = any(r.get(k) for k in r if k.startswith('pbp_b16b_bendesc_') and k.endswith('_amo'))
        cm = any(r.get(k) for k in r if k.startswith('pbp_b16c_bendesc_') and k.endswith('_amo'))
        if not (pv or cm):
            continue
        d = {'pv': 1 if pv else 0, 'cm': 1 if cm else 0}
        if r.get('pbp_b16b_maxplan_pv_yn') == '1':
            d['pva'] = num(r.get('pbp_b16b_maxplan_pv_amt')); d['pvp'] = r.get('pbp_b16b_maxplan_pv_per', '')
        if r.get('pbp_b16c_maxplan_cmp_yn') == '1':
            if r.get('pbp_b16c_maxplan_cmp_type') == '1':
                d['shared'] = 1  # comprehensive shares the preventive maximum
            else:
                d['cma'] = num(r.get('pbp_b16c_maxplan_cmp_amt')); d['cmp'] = r.get('pbp_b16c_maxplan_cmp_per', '')
        get(r['bid_id'])['den'] = d

    # Vision (17a exams, 17b eyewear)
    for r in rows(zf, 'pbp_b17_eye_exams_wear'):
        ex, ew = r.get('pbp_b17a_bendesc_yn') == '1', r.get('pbp_b17b_bendesc_yn') == '1'
        if not (ex or ew):
            continue
        v = {'ex': 1 if ex else 0, 'ew': 1 if ew else 0}
        if ew and r.get('pbp_b17b_maxplan_yn') == '1':
            if r.get('pbp_b17b_comb_maxplan_yn') == '1' and num(r.get('pbp_b17b_comb_maxplan_amt')):
                v['ewa'] = num(r.get('pbp_b17b_comb_maxplan_amt')); v['ewp'] = r.get('pbp_b17b_comb_maxplan_per', '')
            else:
                parts = [num(r.get(k)) for k in ('pbp_b17b_indv_maxplan_amt_egs', 'pbp_b17b_indv_maxplan_amt_cl')]
                parts = [p for p in parts if p]
                if parts:
                    v['ewa'] = max(parts); v['ewp'] = r.get('pbp_b17b_indv_maxplan_per_egs') or r.get('pbp_b17b_indv_maxplan_per_cl', '')
        get(r['bid_id'])['vis'] = v

    # Part D drug tiers: standard retail 30-day cost share (and preferred retail when the plan has it)
    for r in rows(zf, 'pbp_mrx_tier'):
        def cs(kind):
            c, p = r.get(f'mrx_tier_{kind}_copay_1m'), r.get(f'mrx_tier_{kind}_coins_1m')
            if c: return '$' + (str(int(float(c))) if float(c) == int(float(c)) else f'{float(c):.2f}')
            if p: return f'{int(float(p))}%'
            return ''
        t = [int(r.get('mrx_tier_id') or 0), r.get('mrx_tier_label_list', ''), cs('rstd'), cs('rspfd')]
        if t[0]:
            get(r['bid_id']).setdefault('rx', []).append(t)

    for r in rows(zf, 'pbp_mrx'):
        if r.get('mrx_drug_ben_yn') == '1' and r.get('mrx_benefit_type') == '1':
            get(r['bid_id'])['rxstd'] = 1  # CMS defined-standard Part D: 25% coinsurance after the deductible

    out = {}
    for bid, b in B.items():
        if 'rx' in b:
            b['rx'].sort()
        combo = b.pop('combo', [])
        flex = []
        for g in combo:
            otc_only = all(c in ('13b', '18c') for c in g['codes'])
            o = b.get('otc')
            if otc_only and o is not None and not o.get('amt'):
                o.update(amt=g['amt'], per=g['per'], m=g['m'] or o.get('m', []))
                continue
            if otc_only and o is not None:
                continue
            if any(c == '13b' for c in g['codes']) and o is not None:
                o['inflex'] = 1
            if any(c.startswith('16') for c in g['codes']) and 'den' in b:
                b['den']['inflex'] = 1
            if any(c.startswith('17') for c in g['codes']) and 'vis' in b:
                b['vis']['inflex'] = 1
            f = {k: g[k] for k in ('n', 'amt', 'per', 'cats', 'm', 'ss')}
            if '13b' in g['codes'] and o is not None and o.get('amt') == g['amt'] and o.get('per') == g['per']:
                f['up'] = 1  # same money as the OTC wallet, just usable on more categories (not an extra card)
            flex.append(f)
        if flex:
            b['flex'] = flex
        # a package with no extra requirement and the same amount as an existing allowance is that allowance's
        # chronic-condition upgrade, not new money
        o = b.get('otc') or {}
        for p in b.get('pk', []):
            if not p['pre'] and ((o.get('amt') == p['amt'] and o.get('per') == p['per'])
                                 or any(g['amt'] == p['amt'] and g['per'] == p['per'] for g in flex)
                                 or (b.get('food') or {}).get('amt') == p['amt'] and (b.get('food') or {}).get('per') == p['per']):
                p['up'] = 1
        out[bid] = b
    return out

def info(raw):
    zf = zipfile.ZipFile(io.BytesIO(raw))
    rd = next((n for n in zf.namelist() if n.lower().startswith('readme')), None)
    txt = zf.read(rd).decode('latin1') if rd else ''
    m = re.search(r'CHANGE LOG: Updates on ([A-Za-z]+ \d{1,2}, \d{4})', txt)
    dates = [i.date_time for i in zf.infolist() if i.filename.lower().endswith('.txt')]
    newest = max(dates) if dates else None
    return {'changelog': m.group(1) if m else '', 'files_dated': f'{newest[1]:02d}/{newest[2]:02d}/{newest[0]}' if newest else ''}
