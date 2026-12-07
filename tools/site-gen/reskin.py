# Puts the site's other pages in the "Call the show" look: shared amber header (+ the page's own section bar),
# /product.css after the page's own styles, the shared amber footer. Run again safely: skips pages already done.
import re, sys, os
pub = sys.argv[1]
home = open(os.path.join(pub, 'index.html')).read()
top = re.search(r'<header class="site-top">.*?</header>', home, re.S).group(0)
foot = re.search(r'<footer class="site-foot">.*?</footer>', home, re.S).group(0)
# path: (icon or None, name in the section bar or None for no bar)
pages = {'screens': ('studio', 'Screens'), 'switcher': ('switcher', 'Switcher'),
         'multiview': ('multiview', 'Multiview'), 'intercom': ('intercom', 'Helios'),
         'backtime': (None, 'Backtime'), 'led-wall-calculator': (None, 'LED Wall Calculator'),
         'pixel-map': (None, 'Pixel Map Maker'), 'ndi-bandwidth': (None, 'NDI Bandwidth Calculator'),
         'multiview/join': ('multiview', 'Multiview'),
         'licenses': (None, None), 'refund-policy': (None, None), 'feedback': (None, None)}
for d, (icon, name) in pages.items():
    p = os.path.join(pub, d, 'index.html'); s = open(p).read()
    if 'product.css' in s:
        # already in the site look: refresh the shared header and footer from the home page
        s = re.sub(r'<header class="site-top">.*?</header>', lambda m: top, s, count=1, flags=re.S)
        s = re.sub(r'<footer class="site-foot">.*?</footer>', lambda m: foot, s, count=1, flags=re.S)
        s = s.replace('/product.css">', '/product.css?v=2">').replace('/product.css?v=2?v=2', '/product.css?v=2')
        s = s.replace('<meta name="theme-color" content="#ffb224">', '<meta name="theme-color" content="#000000">')
        s = re.sub(r'family=Sora:wght@[0-9;]+', 'family=Sora:wght@300;400;600;700', s, count=1)
        open(p, 'w').write(s); print('refreshed', d); continue
    m = re.search(r'<header class="top">.*?</header>', s, re.S) or re.search(r'<header><div class="wrap">.*?</header>', s, re.S)
    old = m.group(0); new = top
    if name:
        nm = re.search(r'(<nav[^>]*>)(.*?)</nav>', old, re.S)
        links = [a for a in re.findall(r'<a [^>]*>.*?</a>', nm.group(2), re.S) if 'href="#' in a] if nm else []
        cta = re.search(r'<a class="btn primary sm"[^>]*>.*?</a>', old, re.S)
        img = f'<img src="/media/apps/{icon}.png?v=2" alt="" width="34" height="34">' if icon else ''
        bar = f'{nm.group(1)}{"".join(links)}</nav>' if links else ''
        new += (f'\n<div class="subnav"><div class="wrap"><a class="app" href="{"#top" if links else "/" + d.split("/")[0] + "/"}">{img}{name}</a>'
                f'{bar}{cta.group(0) if cta else ""}</div></div>')
    s = s.replace(old, new, 1)
    s = re.sub(r'<footer[^>]*>.*?</footer>', foot, s, count=1, flags=re.S)
    s = re.sub(r'family=Sora:wght@[0-9;]+', 'family=Sora:wght@300;400;600;700', s, count=1)
    if 'JetBrains' not in s:
        s = s.replace('family=Inter:wght@400;500;600&', 'family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;700&', 1)
    s = s.replace('<meta name="theme-color" content="#0b0c0e">', '<meta name="theme-color" content="#000000">', 1)
    i = s.index('</head>'); j = s.rindex('</style>', 0, i) + len('</style>')
    s = s[:j] + '\n<link rel="stylesheet" href="/product.css?v=2">' + s[j:]
    open(p, 'w').write(s); print('ok', d)
