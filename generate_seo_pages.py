"""
Regenerates the static SEO landing pages and sitemap.xml.
Run from the project folder:  python3 generate_seo_pages.py
When your domain is final, change BASE below and run again.
"""
import html, json, os, re

BASE = "https://myjoli.in"
TODAY = "2026-12-18"
DISTRICTS = {
    'Thiruvananthapuram': ['Attingal', 'Chirayinkeezhu', 'Nedumangad', 'Neyyattinkara', 'Thiruvananthapuram'],
    'Kollam': ['Karunagappally', 'Kollam', 'Kottarakkara', 'Kunnathur', 'Pathanapuram'],
    'Pathanamthitta': ['Adoor', 'Kozhencherry', 'Mallappally', 'Ranni', 'Thiruvalla'],
    'Alappuzha': ['Ambalappuzha', 'Chengannur', 'Karthikappally', 'Kuttanad', 'Mavelikkara'],
    'Kottayam': ['Changanassery', 'Kanjirappally', 'Kottayam', 'Meenachil', 'Vaikom'],
    'Idukki': ['Devikulam', 'Idukki', 'Peerumade', 'Thodupuzha'],
    'Ernakulam': ['Aluva', 'Kanayannur', 'Kochi', 'Kothamangalam', 'Kunnathunad', 'Muvattupuzha', 'Paravur'],
    'Thrissur': ['Chalakudy', 'Chavakkad', 'Kodungallur', 'Mukundapuram', 'Talappilly', 'Thrissur'],
    'Palakkad': ['Alathur', 'Chittur', 'Mannarkad', 'Ottapalam', 'Palakkad', 'Pattambi'],
    'Malappuram': ['Ernad', 'Kondotty', 'Nilambur', 'Perinthalmanna', 'Ponnani', 'Tirur', 'Tirurangadi'],
    'Kozhikode': ['Kozhikode', 'Koyilandy', 'Thamarassery', 'Vadakara'],
    'Wayanad': ['Mananthavady', 'Sulthan Bathery', 'Vythiri'],
    'Kannur': ['Iritty', 'Kannur', 'Taliparamba', 'Thalassery'],
    'Kasaragod': ['Hosdurg', 'Kasaragod', 'Manjeswaram', 'Vellarikundu'],
}

def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')

def esc(s):
    return html.escape(s, quote=True)

def district_file(d):
    return f"jobs-district-{slug(d)}.html"

def taluk_file(t):
    return f"jobs-in-{slug(t)}.html"

def page(title, desc, filename, h1, paragraphs, crumbs, faqs, related_links):
    url = f"{BASE}/{filename}"
    crumb_html = ' › '.join(
        f'<a href="{esc(u)}">{esc(n)}</a>' if u else esc(n) for n, u in crumbs
    )
    body_paras = ''.join(f'<p>{esc(p)}</p>' for p in paragraphs)
    faq_html = ''.join(f'<b>{esc(q)}</b><p>{esc(a)}</p>' for q, a in faqs)
    related_html = ''.join(f'<li><a href="{esc(u)}">{esc(n)}</a></li>' for n, u in related_links)
    ld = {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "name": n, "item": f"{BASE}/{u}" if u else None}
                for i, (n, u) in enumerate(crumbs)
            ]},
            {"@type": "FAQPage", "mainEntity": [
                {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faqs
            ]},
        ],
    }
    # Drop null items so the structured data stays valid
    for item in ld["@graph"][0]["itemListElement"]:
        if item["item"] is None:
            del item["item"]
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{esc(title)}</title>
  <meta name="description" content="{esc(desc)}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="{esc(url)}">
  <meta name="theme-color" content="#6D4AFF">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="MyJoli">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(desc)}">
  <meta property="og:url" content="{esc(url)}">
  <meta property="og:image" content="{BASE}/icon-512.png">
  <meta property="og:locale" content="en_IN">
  <script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
  <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png">
  <link rel="apple-touch-icon" href="/favicon-192.png">
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main id="app" class="seo-page">
    <div class="seo">
      <div class="topbar"><span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span></div>
      <p class="crumbs">{crumb_html}</p>
      <h1>{esc(h1)}</h1>
      {body_paras}
      <a class="cta" href="index.html">Browse all vacancies on MyJoli</a>
      <h2>Frequently asked questions</h2>
      <div class="faq">{faq_html}</div>
      <h2>Nearby areas</h2>
      <ul>{related_html}</ul>
    </div>
  </main>
</body>
</html>
"""

def write(name, content, out_dir):
    with open(os.path.join(out_dir, name), 'w', encoding='utf-8') as f:
        f.write(content)

def main():
    out_dir = os.path.dirname(os.path.abspath(__file__))
    pages = []
    for d, taluks in DISTRICTS.items():
        dfile = district_file(d)
        taluk_links = [(t, taluk_file(t)) for t in taluks]
        content = page(
            title=f"Part-time and Daily Jobs in {d} District, Kerala | MyJoli",
            desc=f"Find part-time, full-time and daily-wage jobs across {d} district in Kerala. Free to browse. Contact employers on WhatsApp or by phone.",
            filename=dfile,
            h1=f"Part-time and daily jobs in {d} district",
            paragraphs=[
                f"MyJoli lists part-time, full-time and daily-wage vacancies at local shops, hotels, delivery services and event businesses across {d} district.",
                f"Choose a taluk below to see vacancies in that area, or browse the whole district on the app. Employers post their vacancies for free, and you contact them directly on WhatsApp or by phone.",
            ],
            crumbs=[("Home", "index.html"), ("Kerala", None), (d, None)],
            faqs=[
                (f"Is it free to find jobs in {d} on MyJoli?", "Yes. Browsing vacancies and contacting employers is free for job seekers."),
                (f"How do I contact a shop in {d}?", "Open a vacancy, sign in with Google, then reach the shop on WhatsApp or by phone."),
                (f"Can shops in {d} post vacancies?", "Yes. Posting a vacancy is free and stays up until the shop removes it."),
            ],
            related_links=taluk_links,
        )
        write(dfile, content, out_dir)
        pages.append(dfile)

        for t in taluks:
            tfile = taluk_file(t)
            siblings = [(s, taluk_file(s)) for s in taluks if s != t][:4]
            siblings.append((f"{d} district", dfile))
            content = page(
                title=f"Part-time and Daily Jobs in {t}, {d} | MyJoli",
                desc=f"Find part-time, full-time and daily-wage jobs in {t} taluk, {d} district, Kerala. Free to browse. Contact employers directly on WhatsApp or by phone.",
                filename=tfile,
                h1=f"Part-time and daily jobs in {t}",
                paragraphs=[
                    f"MyJoli lists part-time, full-time and daily-wage vacancies in {t} taluk, {d} district. Shops and businesses post their openings for free, and you can contact them on WhatsApp or by phone.",
                    f"Filter by job type and hours a day, or search by shop name or kind of work. There is no agency in between, so you speak to the employer directly.",
                ],
                crumbs=[("Home", "index.html"), ("Kerala", None), (d, dfile), (t, None)],
                faqs=[
                    (f"Are part-time jobs in {t} free to find on MyJoli?", "Yes. Browsing vacancies and contacting employers is free for job seekers."),
                    (f"How do I contact an employer in {t}?", "Open a vacancy, sign in with Google, then reach the shop on WhatsApp or by phone."),
                    (f"Can shops in {t} post a vacancy?", "Yes. Posting is free and stays up until the shop removes it."),
                ],
                related_links=siblings,
            )
            write(tfile, content, out_dir)
            pages.append(tfile)

    urls = ['index.html'] + pages
    sitemap = ['<?xml version="1.0" encoding="UTF-8"?>',
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for u in urls:
        loc = f"{BASE}/" if u == 'index.html' else f"{BASE}/{u}"
        sitemap.append(f"  <url><loc>{esc(loc)}</loc><lastmod>{TODAY}</lastmod></url>")
    sitemap.append('</urlset>')
    write('sitemap.xml', '\n'.join(sitemap) + '\n', out_dir)
    print(f"Generated {len(pages)} landing pages and sitemap.xml")

if __name__ == '__main__':
    main()
