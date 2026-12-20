# Cricket Scorer

Ball-by-ball cricket scoring for small-sided games, with a lives system: each batter has several lives, and a team's wickets are the lives it has lost. It supports limited-overs and Test matches (days and sessions), live viewing on other devices, match history and player career stats.

Plain HTML/CSS/JavaScript with Firebase Firestore (project `cricket-6f153`). No build step.

## Run locally
```
python -m http.server 5173
```
Then open http://localhost:5173.

## Deploy
Any static host works. On Vercel: import the repo, choose Framework Preset "Other", leave the build command empty and the output directory as the root.

## Files
- `engine.js`: scoring rules (pure functions)
- `app.js`: screens and routing
- `db.js`: Firestore reads and writes (collections `liveMatches`, `matches`, `innings`)
- `style.css`, `index.html`
