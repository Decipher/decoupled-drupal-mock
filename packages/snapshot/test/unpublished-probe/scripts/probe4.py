#!/usr/bin/env python3
"""probe4.py: CM site. A node unpublished in one language and published in another, in filtered and sorted lists. Raw answers in raw2/p4-with/, listed in raw2/manifest-p4-with.json."""
import base64, gzip, json, os, urllib.error, urllib.request
R = os.path.dirname(os.path.abspath(__file__)) + '/'; fx = json.load(open(R + 'raw/setup-with.json')); ents = json.load(open(R + 'raw2/setup2-with.json'))['entities']['node']
os.makedirs(R + 'raw2/p4-with', exist_ok=True); man = []; ROOT = os.environ['PROBE_WITH']; A = fx['accounts']
P = {'visitor': None, 'AC': 'acc_none', 'AC + any': A['view any unpublished content'], 'AC + administer nodes': A['administer nodes'], 'AC + bypass': A['bypass node access']}
for key in ('tr_article_en0_es1', 'tr_article_en1_es0', 'tr_probe_plain_en0_es1', 'article_unpub'):
    u = fx['ids'][key]; b = ents[u]['bundle']; nid = ents[u]['id']
    for lang in ('en', 'es'):
        for p, a in P.items():
            row = []
            for q in ('single', 'sort=-created', 'sort=title', f'filter[drupal_internal__nid]={nid}', 'filter[status]=0', 'filter[status]=1'):
                url = f'{ROOT}/{lang}/jsonapi/node/{b}' + (f'/{u}' if q == 'single' else f'?{q}'); h = {'Accept': 'application/vnd.api+json'}
                if a: h['Authorization'] = 'Basic ' + base64.b64encode((a + ':' + os.environ['PROBE_PASSWORD']).encode()).decode()
                try: r = urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90); s = r.status
                except urllib.error.HTTPError as e: r, s = e, e.code
                body = json.loads(r.read()); d = body.get('data') or []; d = d if isinstance(d, list) else [d]
                om = any(u in v.get('href', '') for v in ((body.get('meta') or {}).get('omitted') or {}).get('links', {}).values())
                c = str(s) if s != 200 else 'P' if any(x['id'] == u for x in d) else 'n' if om else '-'
                f = f'raw2/p4-with/{len(man) + 1:04}.json.gz'
                with gzip.open(R + f, 'wt') as o: json.dump({'status': s, 'headers': {'content-type': r.headers.get('content-type')}, 'body': body}, o)
                man.append({'file': f, 'site': 'with', 'debug': True, 'node': key, 'lang': lang, 'perm': p, 'account': a, 'request': q, 'url': url.replace(ROOT, ''), 'status': s, 'result': c}); row.append(c)
            print(key, lang, '|', p, '|', ' '.join(row))
json.dump(man, open(R + 'raw2/manifest-p4-with.json', 'w'), indent=1)
