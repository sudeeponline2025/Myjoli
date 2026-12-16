# MyJoli

Part-time and full-time vacancies at local shops in Kerala. Free for job seekers and shops.

## Stack
- Plain HTML, CSS and JavaScript (ES modules). No build step.
- Firebase Authentication (Google sign-in only) and Cloud Firestore.
- Hosted on Netlify, source on GitHub.
- Installable as a web app (PWA).

## Files (all at the root, no folders)
index.html, styles.css, app.js, firebase-config.js, sw.js, manifest.webmanifest, logo.svg, icon-192.png, icon-512.png, netlify.toml, firestore.rules, README.md, .gitignore

## Firebase setup
1. Firestore: create the database in asia-south1 (Mumbai). Paste firestore.rules into Rules and publish.
2. Authentication: enable only the Google provider. Phone sign-in is not used, so no paid plan is needed.
3. Authentication → Settings → Authorized domains: add localhost and your Netlify domain.

## Local preview
Serve the folder with any static server, for example `npx serve .`. Google sign-in needs localhost or https, so do not open index.html directly from disk.

## Releasing
1. Change `CACHE` in sw.js (for example myjoli-v8) so returning visitors get the new files.
2. Commit and push to main. Netlify redeploys automatically.

## Security notes
- The Firebase web config is public by design. Security comes from firestore.rules and, later, Firebase App Check.
- Never commit secret keys or admin credentials.
