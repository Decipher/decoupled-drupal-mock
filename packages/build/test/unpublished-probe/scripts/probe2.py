#!/usr/bin/env python3
"""probe2.py <with|without> <debug-true|debug-false>: the collection matrix. One file per answer in raw2/<site>-<label>/, listed in raw2/manifest-<site>-<label>.json."""
import base64, gzip, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
site, label = sys.argv[1:3]
R = os.path.dirname(os.path.abspath(__file__)) + '/'
fx = json.load(open(f'{R}raw/setup-{site}.json')); fx2 = json.load(open(f'{R}raw2/setup2-{site}.json')); ex = json.load(open(f'{R}raw/setup-extra-{site}.json'))
ROOT = os.environ['PROBE_' + site.upper()]; BASE = ROOT + ('/en/jsonapi' if site == 'with' else '/jsonapi')
D = f'raw2/{site}-{label}'; os.makedirs(R + D, exist_ok=True); man = []; n = 0
KEEP = ('content-type', 'www-authenticate', 'cache-control', 'x-drupal-cache-contexts', 'location')
ID = fx['ids']; ENT = {u: dict(e, type=t) for t, es in fx2['entities'].items() for u, e in es.items()}
AC = 'access content'
ACC = {'(visitor)': None, AC: 'acc_none'}
for k in ('view any unpublished content', 'view own unpublished content', 'bypass node access', 'administer nodes', 'view own unpublished media', 'administer media', 'view unpublished block content', 'access block library', 'administer block content', 'administer taxonomy'):
    if k in fx['accounts']: ACC[f'{AC} + {k}'] = fx['accounts'][k]
for k, x in fx2['accounts'].items(): ACC[f'{AC} + {k}'] = x['account']
for k, x in ex.items():
    if 'administer' not in k: ACC[f'{AC} + view media + {k}'] = x['account']
ACC['(uid 1)'] = 'admin'
def uid(a): return str(fx2['uids'][a]) if a else None
def get(url, acc, accept='application/vnd.api+json'):
    h = {'Accept': accept}
    if acc: h['Authorization'] = 'Basic ' + base64.b64encode((acc + ':' + os.environ['PROBE_PASSWORD']).encode()).decode()
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90); s, hd, b = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e: s, hd, b = e.code, e.headers, e.read()
    try: b = json.loads(b)
    except ValueError: b = {'_raw': b.decode('utf8', 'replace')}
    return s, {k: v for k, v in ((k.lower(), v) for k, v in hd.items()) if k in KEEP}, b
def rec(perm, what, kind, query, url, targets, follow=False, accept='application/vnd.api+json'):
    global n
    acc, page = ACC[perm], 1
    while url:
        s, hd, b = get(url, acc, accept); n += 1
        f = f'{D}/{n:04}.json.gz'
        with gzip.open(R + f, 'wt') as o: json.dump({'status': s, 'headers': hd, 'body': b}, o)
        data = b.get('data'); lst = data if isinstance(data, list) else [data] if data else []
        nxt = (b.get('links') or {}).get('next', {}).get('href') if isinstance(b.get('links'), dict) else None
        om = {k: v for k, v in ((b.get('meta') or {}).get('omitted') or {}).get('links', {}).items() if k != 'help'} if isinstance(b.get('meta'), dict) else {}
        man.append({'n': n, 'file': f, 'site': site, 'debug': label == 'debug-true', 'perm': perm, 'account': acc, 'what': what, 'kind': kind, 'query': query, 'page': page, 'url': url.replace(ROOT, ''), 'status': s, 'targets': targets,
            'data': [x.get('id') for x in lst if isinstance(x, dict)], 'included': [x['id'] for x in b.get('included', [])] if isinstance(b.get('included'), list) else [], 'omitted': [[v['href'].replace(ROOT, ''), v['meta']['detail']] for v in om.values()],
            'next': bool(nxt), 'errors': [e.get('detail') for e in b.get('errors', [])] if isinstance(b.get('errors'), list) else ([b['details']] if 'details' in b else [])})
        url, page = (nxt if follow else None), page + 1
q = lambda s: urllib.parse.quote(s, safe='')
def matrix(perm, t, bundle, path, others, sorts, full):
    acc = ACC[perm]; base = f'{BASE}/{path}'
    own = next((u for u, e in ENT.items() if acc and acc != 'admin' and e['type'] == t and e['bundle'] == bundle and not e['published'] and str(e['uid']) == uid(acc)), None)
    T = {'other': others} | ({'own': own} if own else {})
    qs = [''] + [f'sort={s}' for s in sorts] + ['filter[status]=0']
    if full: qs += ['filter[status]=1']
    for x in qs: rec(perm, path, 'collection', x, base + (f'?{x}' if x else ''), T, True)
    for w, u in T.items():
        rec(perm, path, 'single', '', f'{base}/{u}', {w: u})
        if full:
            rec(perm, path, 'collection', 'filter[title]=<title>', f"{base}?filter[title]={q(ENT[u]['label'])}", {w: u})
            rec(perm, path, 'collection', 'filter[drupal_internal__nid]=<nid>', f"{base}?filter[drupal_internal__nid]={ENT[u]['id']}", {w: u})
            rec(perm, path, 'collection', 'filter[id]=<uuid>', f"{base}?filter[id]={u}", {w: u})
    for x in ('', f'sort={sorts[0]}', 'filter[status]=0'): rec(perm, path, 'paged', x, f'{base}?page[limit]=10' + (f'&{x}' if x else ''), T, True)
    return own
def host(perm, key, field, T):
    h = f'{BASE}/node/probe_plain/{ID[key]}'
    rec(perm, field, 'include', field, f'{h}?include={field}', T); rec(perm, field, 'related', field, f'{h}/{field}', T); rec(perm, field, 'relationship', field, f'{h}/relationships/{field}', T)
    rec(perm, field, 'related', field + '?sort', f'{h}/{field}?sort=-created', T)
t0 = time.time()
NODES = [k for k in ACC if 'media' not in k and 'block' not in k and 'taxonomy' not in k]
for p in NODES:
    owned = {}
    for b in ('article', 'probe_plain'):
        k = 'article' if b == 'article' else 'plain'
        own = matrix(p, 'node', b, f'node/{b}', ID[k + '_unpub'], ['drupal_internal__nid', '-drupal_internal__nid', 'id', '-created', 'title'] if True else [], True)
        if own: owned[k] = own
        if site == 'with':
            for w, u in {'other': ID[k + '_unpub'], **({'own': own} if own else {})}.items():
                rec(p, f'node/{b}', 'router', w, f"{ROOT}/router/translate-path?_format=json&path=/en/node/{ENT[u]['id']}", {w: u}, accept='application/json')
    host(p, 'host', 'field_p_node', {'other article': ID['article_unpub'], 'other plain': ID['plain_unpub']})
    if owned and ACC[p] in fx['accounts'].values(): host(p, 'host_own', 'field_p_node', {'own ' + k: u for k, u in owned.items()})
    print(p, n, round(time.time() - t0), flush=True)
any_ = f'{AC} + view any unpublished content'
for t, b, field, sorts, who in (
    ('media', 'probe_media', 'field_p_media', ['-created', 'drupal_internal__mid'], [k for k in ACC if 'media' in k]),
    ('block_content', 'probe_block', 'field_p_block', ['-changed', 'drupal_internal__id'], [k for k in ACC if 'block' in k]),
    ('taxonomy_term', 'probe_tags', 'field_p_term', ['-changed', 'drupal_internal__tid'], [k for k in ACC if 'taxonomy' in k])):
    u = ID[{'media': 'media', 'block_content': 'block', 'taxonomy_term': 'term'}[t] + '_unpub']
    for p in ['(visitor)', AC] + [k for k in (any_,) if k in ACC] + who + ['(uid 1)']:
        matrix(p, t, b, f'{t}/{b}', u, sorts, False)
        h = f'{BASE}/node/probe_plain/{ID["host"]}'
        rec(p, f'{t}/{b}', 'include', field, f'{h}?include={field}', {'other': u}); rec(p, f'{t}/{b}', 'related', field, f'{h}/{field}', {'other': u}); rec(p, f'{t}/{b}', 'relationship', field, f'{h}/relationships/{field}', {'other': u})
    print(t, n, round(time.time() - t0), flush=True)
json.dump(man, open(f'{R}raw2/manifest-{site}-{label}.json', 'w'), indent=1)
print(n, 'requests', round(time.time() - t0), 's')
