#!/usr/bin/env python3
"""probe3.py <with|without> <debug-true|debug-false>: 'administer nodes' in paged lists, and a published node with a later draft. Raw answers in raw2/p3-<site>-<label>/, listed in raw2/manifest-p3-<site>-<label>.json."""
import base64, gzip, json, os, sys, urllib.error, urllib.request
site, label = sys.argv[1:3]; R = os.path.dirname(os.path.abspath(__file__)) + '/'
fx = json.load(open(f'{R}raw/setup-{site}.json')); ROOT = os.environ['PROBE_' + site.upper()]
BASE = ROOT + ('/en/jsonapi' if site == 'with' else '/jsonapi'); D = f'raw2/p3-{site}-{label}'; os.makedirs(R + D, exist_ok=True); man = []
unpub = {u for v in json.load(open(f'{R}raw2/setup2-{site}.json'))['entities'].values() for u, e in v.items() if not e['published']}
def go(perm, acc, name, url):
    pages = []
    while url:
        h = {'Accept': 'application/vnd.api+json'}
        if acc: h['Authorization'] = 'Basic ' + base64.b64encode((acc + ':' + os.environ['PROBE_PASSWORD']).encode()).decode()
        try: r = urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90); s = r.status
        except urllib.error.HTTPError as e: r, s = e, e.code
        b = json.loads(r.read()); f = f'{D}/{len(man) + 1:04}.json.gz'
        with gzip.open(R + f, 'wt') as o: json.dump({'status': s, 'headers': {k.lower(): v for k, v in r.headers.items() if k.lower() in ('content-type', 'www-authenticate', 'cache-control')}, 'body': b}, o)
        d = b.get('data'); d = d if isinstance(d, list) else [d] if d else []; om = [k for k in ((b.get('meta') or {}).get('omitted') or {}).get('links', {}) if k != 'help']; nx = (b.get('links') or {}).get('next', {}).get('href')
        man.append({'file': f, 'site': site, 'debug': label, 'perm': perm, 'account': acc, 'request': name, 'url': url.replace(ROOT, ''), 'status': s, 'rows': len(d), 'unpublished': sum(x['id'] in unpub for x in d), 'omitted': len(om), 'next': bool(nx), 'titles': [x['attributes'].get('title') for x in d] if 'Forward' in name else None, 'errors': [e.get('detail') for e in b.get('errors', [])]})
        pages.append(man[-1]); url = nx
    return pages
P = {'visitor': None, 'AC': 'acc_none', 'AC + administer nodes': fx['accounts']['administer nodes'], 'AC + bypass node access': fx['accounts']['bypass node access']}
if 'view any unpublished content' in fx['accounts']: P['AC + any'] = fx['accounts']['view any unpublished content']
for b, k in (('article', 'article_unpub'), ('probe_plain', 'plain_unpub')):
    for p, a in P.items():
        x = go(p, a, 'single', f'{BASE}/node/{b}/{fx["ids"][k]}')[0]; print(b, p, 'single', x['status'], x['errors'])
        for q in ('', 'sort=-created', 'sort=title', 'filter[status]=0', 'filter[status]=0&sort=-created'):
            for l in ('', 'page[limit]=10'):
                u = '&'.join(y for y in (q, l) if y); r = go(p, a, u or 'plain', f'{BASE}/node/{b}' + (f'?{u}' if u else ''))
                print(b, '|', p, '|', u or 'plain', '|', ' '.join(f"{y['rows']}({y['unpublished']}u,{y['omitted']}om){'>' if y['next'] else ''}" for y in r))
if site == 'with':
    f = json.load(open(R + 'raw2/setup3-with.json')); P['author, AC + own'] = 'probe_author'; P['uid 1'] = 'admin'
    for p, a in P.items():
        for n, u in (('single', f"/{f['uuid']}"), ('by nid', f"?filter[drupal_internal__nid]={f['nid']}"), ('status=0 and nid', f"?filter[status]=0&filter[drupal_internal__nid]={f['nid']}"), ('working copy', f"/{f['uuid']}?resourceVersion=rel:working-copy")):
            for y in go(p, a, 'Forward ' + n, f'{BASE}/node/article{u}'): print('forward |', p, '|', n, '|', y['status'], y['titles'], y['errors'])
        t = [z for y in go(p, a, 'Forward plain', f'{BASE}/node/article') for z in y['titles'] if z.startswith('Forward')]; print('forward |', p, '| plain |', t)
json.dump(man, open(f'{R}raw2/manifest-p3-{site}-{label}.json', 'w'), indent=1); print(len(man), 'requests')
