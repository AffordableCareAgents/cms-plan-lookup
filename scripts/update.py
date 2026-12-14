"""Monthly refresh of the 2027 Medicare plan lookup from the official CMS Landscape file.

1. Reads the CMS Prescription Drug Coverage page and finds the newest CY2027 landscape zip.
2. If the release differs from site/data/meta.json (or --force), downloads it and rebuilds
   per-state JSON + the ZIP->county index.
3. Reads the CMS PBP Benefits page; when the PBP file changes (or the landscape was rebuilt), merges
   extra-benefit highlights (OTC, flex allowance, dental, vision, Rx tiers, Part B giveback) into each plan as 'b'.
   The validated PBP extract is cached in source/pbp_benefits.json so a landscape rebuild never loses it.
4. Always stamps the 'checked' date. Prior-year (CY2026) comparison files are static.
Fails loudly (non-zero exit) on any validation problem so a bad file never overwrites good data.
"""
import benefits, collections, csv, datetime, io, json, os, re, sys, unicodedata, urllib.request, zipfile

YEAR = os.environ.get('PLAN_YEAR', '2027')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'site', 'data')
PAGE = 'https://www.cms.gov/medicare/coverage/prescription-drug-coverage'
UA = {'User-Agent': 'Mozilla/5.0 (compatible; ACA-plan-lookup/1.0; +https://affordablecareagents.com)'}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180) as r:
        return r.read()

def latest_zip():
    html = get(PAGE).decode('utf-8', 'ignore')
    found = sorted(set(re.findall(rf'/files/zip/cy{YEAR}-landscape-(\d{{6}}(?:-?\d+)?)\.zip', html)))
    if not found:
        sys.exit(f'No CY{YEAR} landscape zip found on {PAGE}')
    rel = found[-1]
    return rel, f'https://www.cms.gov/files/zip/cy{YEAR}-landscape-{rel}.zip'

PBP_PAGE = f'https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data/benefits-data/pbp-benefits-{YEAR}'
PBP_CACHE = os.path.join(ROOT, 'source', 'pbp_benefits.json')

def pbp_zip():
    html = get(PBP_PAGE).decode('utf-8', 'ignore')
    found = sorted(set(re.findall(rf'/files/zip/pbp-benefits-{YEAR}[\w-]*\.zip', html)))
    if not found:
        sys.exit(f'No PBP {YEAR} zip found on {PBP_PAGE}')
    return 'https://www.cms.gov' + found[-1]

def apply_benefits(B):
    hit = total = 0
    for fn in sorted(os.listdir(OUT)):
        if not re.fullmatch(r'[A-Z]{2}\.json', fn): continue
        path = os.path.join(OUT, fn); d = json.load(open(path))
        for pid, p in d['plans'].items():
            total += 1
            p.pop('b', None)
            if pid in B: p['b'] = B[pid]; hit += 1
        with open(path, 'w') as f:
            json.dump(d, f, separators=(',', ':'))
    return hit, total

def money(v):
    v = (v or '').replace('$', '').replace(',', '').strip()
    try: return float(v)
    except ValueError: return None

def star(v):
    try: return float(v)
    except (TypeError, ValueError): return v if v and v != 'Not Applicable' else None

def na(v): return '' if v == 'Not Applicable' else (v or '')

def col(r, *names):
    for n in names:
        if n in r: return r[n]
    return ''

ST = {'01':'AL','02':'AK','04':'AZ','05':'AR','06':'CA','08':'CO','09':'CT','10':'DE','11':'DC','12':'FL','13':'GA','15':'HI','16':'ID','17':'IL','18':'IN','19':'IA','20':'KS','21':'KY','22':'LA','23':'ME','24':'MD','25':'MA','26':'MI','27':'MN','28':'MS','29':'MO','30':'MT','31':'NE','32':'NV','33':'NH','34':'NJ','35':'NM','36':'NY','37':'NC','38':'ND','39':'OH','40':'OK','41':'OR','42':'PA','44':'RI','45':'SC','46':'SD','47':'TN','48':'TX','49':'UT','50':'VT','51':'VA','53':'WA','54':'WV','55':'WI','56':'WY','72':'PR','60':'AS','66':'GU','69':'MP','78':'VI'}

def basic(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[\s.\'-]+', '', s)

def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower().replace('.', '').replace("'", '').replace('-', ' ')
    s = re.sub(r'\s+(county|parish|borough|census area|city and borough|municipality|municipio|island|islands|district)$', '', s)
    return re.sub(r'\s+', '', s)

def build(raw, release):
    zf = zipfile.ZipFile(io.BytesIO(raw))
    csvname = next(n for n in zf.namelist() if n.lower().endswith('.csv'))
    readme = next((n for n in zf.namelist() if 'readme' in n.lower()), None)
    updated = ''
    if readme:
        m = re.search(r'Data Last Updated:\s*([\d/]+)', zf.read(readme).decode('latin1'))
        updated = m.group(1) if m else ''
    rows = list(csv.DictReader(io.TextIOWrapper(zf.open(csvname), encoding='utf-8-sig', errors='replace')))
    rows = [{k.strip(): (v or '').strip() for k, v in r.items() if k} for r in rows]
    if len(rows) < 50000:
        sys.exit(f'Refusing to publish: only {len(rows)} rows in {csvname}')
    plans = collections.defaultdict(dict)
    states = collections.defaultdict(lambda: {'counties': collections.defaultdict(list), 'pdp': [], 'name': ''})
    for r in rows:
        pid = col(r, 'Contract Plan Segment ID', 'ContractPlanSegmentID'); st = r['State Territory Abbreviation']
        if pid not in plans[st]:
            p = {'id': pid, 'cat': r['Contract Category Type'], 'parent': r['Parent Organization Name'], 'org': r['Organization Marketing Name'],
                 'contract': r['Contract Name'], 'name': r['Plan Name'], 'type': r['Plan Type'], 'snp': na(r.get('SNP Type')),
                 'dsnp': na(r.get('Dual Eligible SNP (D-SNP) Integration Status')), 'partd': r.get('Part D Coverage Indicator', ''),
                 'drugcat': na(r.get('Drug Benefit Category')), 'ded': money(r.get('Annual Part D Deductible Amount')),
                 'pdprem': money(r.get('Part D Total Premium')), 'pcprem': money(r.get('Part C Premium')),
                 'prem': money(r.get('Monthly Consolidated Premium (Part C + D)')), 'moop': na(r.get('In-Network Maximum Out-of-Pocket (MOOP) Amount')),
                 'starC': star(r.get('Part C Summary Star Rating')), 'starD': star(r.get('Part D Summary Star Rating')), 'star': star(r.get('Overall Star Rating')),
                 'sanction': r.get('Sanctioned Plan', ''), 'cap': na(r.get('Enrollment Capacity Limit Accepted')), 'zero': na(r.get('Medicare Zero-Dollar Cost Sharing D-SNP')),
                 'lisprem': money(r.get('Part D Low Income Beneficiary Premium Amount')), 'natpdp': r.get('National PDP', ''),
                 'deminimis': r.get('Voluntary De Minimis Program Participant', ''), 'benchmark': na(r.get('Part D Basic Premium At or Below Regional Benchmark'))}
            if p['cat'] == 'PDP': p['prem'] = p['pdprem']
            plans[st][pid] = p
        S = states[st]; S['name'] = r['State Territory Name']
        if r['County Name'] == 'All Counties':
            if pid not in S['pdp']: S['pdp'].append(pid)
        else:
            S['counties'][r['County Name']].append(pid)
    if len(states) < 50:
        sys.exit(f'Refusing to publish: only {len(states)} states')
    index = {}
    for st, S in states.items():
        with open(os.path.join(OUT, f'{st}.json'), 'w') as f:
            json.dump({'state': st, 'name': S['name'], 'plans': plans[st], 'counties': S['counties'], 'statewide': S['pdp']}, f, separators=(',', ':'))
        index[st] = {'name': S['name'], 'counties': sorted(S['counties'])}
    with open(os.path.join(OUT, 'counties.json'), 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    # ZIP -> county
    lookup = {st: {basic(c): c for c in v['counties']} for st, v in index.items()}
    zips = collections.defaultdict(list)
    with open(os.path.join(ROOT, 'source', 'zcta_county_slim.csv')) as f:
        for r in csv.DictReader(f):
            st = ST.get(r['GEOID_COUNTY_20'][:2])
            if not st: continue
            cn = r['NAMELSAD_COUNTY_20']
            m = lookup.get(st, {}).get(norm(cn))
            zips[r['GEOID_ZCTA5_20']].append([st, m or cn, int(r['AREALAND_PART'] or 0), 1 if m else 0])
    zo = {}
    for k, v in zips.items():
        tot = sum(x[2] for x in v) or 1
        v.sort(key=lambda x: -x[2])
        zo[k] = [[a, b, round(c / tot * 100), m] for a, b, c, m in v]
    with open(os.path.join(OUT, 'zips.json'), 'w') as f:
        json.dump(zo, f, separators=(',', ':'))
    nplans = sum(len(v) for v in plans.values())
    return {'release': release, 'cms_updated': updated, 'rows': len(rows), 'states': len(states), 'plan_state_records': nplans, 'zips': len(zo)}

def main():
    os.makedirs(OUT, exist_ok=True)
    meta_path = os.path.join(OUT, 'meta.json')
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    release, url = latest_zip()
    force = '--force' in sys.argv
    changed = force or release != meta.get('release')
    if changed:
        print(f'Building from {url}')
        info = build(get(url), release)
        prev = meta.get('release')
        meta.update(info, source_url=url, built=datetime.date.today().isoformat())
        meta.setdefault('history', []).append({'release': release, 'cms_updated': info['cms_updated'], 'built': meta['built'], 'previous': prev})
    else:
        print(f'No new CMS release (still {release})')
    # --- extra benefits (CMS PBP) ---
    pbp_url = pbp_zip()
    pm = meta.get('pbp', {})
    if True:  # monthly run: always re-read the PBP zip so a same-URL CMS correction is picked up
        raw = get(pbp_url)
        pinfo = benefits.info(raw)
        if changed or force or pbp_url != pm.get('url') or pinfo != {k: pm.get(k) for k in pinfo} or not os.path.exists(PBP_CACHE):
            print(f'Extracting benefits from {pbp_url}')
            B = benefits.build(raw)
            if len(B) < 3000:
                sys.exit(f'Refusing to publish benefits: only {len(B)} plans in {pbp_url}')
            os.makedirs(os.path.dirname(PBP_CACHE), exist_ok=True)
            with open(PBP_CACHE, 'w') as f:
                json.dump(B, f, separators=(',', ':'))
            pm = dict(pinfo, url=pbp_url, plans=len(B), built=datetime.date.today().isoformat())
            changed = True
    B = json.load(open(PBP_CACHE))
    hit, total = apply_benefits(B)
    if total and hit / total < 0.5:
        sys.exit(f'Refusing to publish: PBP benefits matched only {hit}/{total} plan records')
    pm.update(matched=hit, records=total, page=PBP_PAGE)
    meta['pbp'] = pm
    meta['checked'] = datetime.datetime.now(datetime.timezone.utc).strftime('%m/%d/%Y')
    meta['source_page'] = PAGE
    with open(meta_path, 'w') as f:
        json.dump(meta, f, indent=1)
    gh = os.environ.get('GITHUB_OUTPUT')
    if gh:
        with open(gh, 'a') as f:
            f.write(f'changed={str(changed).lower()}\nrelease={release}\n')

if __name__ == '__main__':
    main()
