# MyJoli

Part-time and full-time vacancies at local shops in Kerala.

## Stack
- Plain HTML, CSS and JavaScript (ES modules). No build step.
- Firebase Auth (Google for job hunters, phone OTP for shop owners) and Cloud Firestore.
- Hosted on Netlify, source on GitHub.
- Installable as a web app (PWA).

## Files (all at the root, no folders)
- index.html: page shell
- styles.css: all styling
- app.js: app logic and screens
- firebase-config.js: Firebase setup
- sw.js: offline cache and install support
- manifest.webmanifest: install settings
- logo.svg, icon-192.png, icon-512.png: app icons
- netlify.toml: Netlify settings
- firestore.rules: paste into Firebase Console → Firestore → Rules
- .gitignore, README.md

## Local preview
Serve the folder with any static server, for example `npx serve .`. Firebase sign-in needs `localhost` or an https domain, so do not open index.html directly from disk.

## Releasing
1. Change `CACHE` in sw.js (for example myjoli-v3).
2. Commit and push to main. Netlify redeploys automatically.

## Security notes
- The Firebase web config is public by design. Security comes from firestore.rules and, later, Firebase App Check.
- Never commit payment secret keys or admin credentials.
