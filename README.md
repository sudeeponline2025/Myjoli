# MyJoli

Part-time and daily jobs at local shops across Kerala. Free for job seekers and shops.

## Stack
- Plain HTML, CSS and JavaScript (ES modules). No build step.
- Firebase Authentication (Google sign-in only) and Cloud Firestore.
- Hosted on Netlify, source on GitHub. Installable as a web app.

## Files (all at the root)
- index.html, app.js, styles.css, firebase-config.js, sw.js, manifest.webmanifest
- logo.svg, icon-192.png, icon-512.png, favicon.ico, favicon-48.png, favicon-96.png, favicon-192.png, favicon-512.png
- robots.txt, sitemap.xml
- jobs-district-*.html and jobs-in-*.html: static SEO landing pages for each district and taluk
- generate_seo_pages.py: rebuilds the landing pages and sitemap
- netlify.toml, firestore.rules, README.md, .gitignore

## SEO setup
1. Set your real domain in `BASE` at the top of generate_seo_pages.py, and in the canonical and og:url tags of index.html (search for `myjoli.in`). Then run `python3 generate_seo_pages.py`.
2. Create a free Google Search Console property for the domain, verify it, and submit sitemap.xml.
3. Search results usually take a few weeks to appear. Keep the taluk pages up to date when new towns are added.

## Firebase setup
1. Firestore: create the database in asia-south1 (Mumbai). Paste firestore.rules into Rules and publish.
2. Authentication: enable only the Google provider.
3. Authentication → Settings → Authorized domains: add localhost and your Netlify domain.

## Local preview
Serve the folder with any static server, for example `npx serve .`. Google sign-in needs localhost or https.

## Releasing
1. Change `CACHE` in sw.js so returning visitors get the new files.
2. Commit and push to main. Netlify redeploys automatically.

## Security notes
- The Firebase web config is public by design. Security comes from firestore.rules and, later, Firebase App Check.
- Never commit secret keys or admin credentials.
