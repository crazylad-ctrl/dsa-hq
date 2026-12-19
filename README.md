# DSA HQ | My Personal Problem Solving Lab

A local first, editorial personal DSA and Competitive Programming command centre integrating the complete **455 question Striver A2Z DSA Sheet** across 18 steps and 61 subtopics, spaced repetition revisions, a structured Markdown problem solving journal, CP tracking, and real data analytics.

## Quick Start (Local)

No Node.js or build step required. Open `index.html` directly in Safari/Chrome, or serve it locally:

```zsh
cd ~/Downloads/dsa-hq
python3 -m http.server 8080
```

Then visit `http://localhost:8080`.

## Deploy (GitHub Pages / Vercel / Netlify)

1. Push this folder to a GitHub repository:
   ```zsh
   cd ~/Downloads/dsa-hq
   git init
   git add .
   git commit -m "Initial commit: DSA HQ"
   git branch -M main
   git remote add origin https://github.com/<your-username>/dsa-hq.git
   git push -u origin main
   ```
2. **GitHub Pages**: Repository Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`.
3. **Netlify / Vercel**: Import the repository with no build command and publish directory `.`.

## Attribution

The 455 question Striver A2Z DSA Sheet structure and problem links are adapted from the public repository [`sujalshekhar/StriverSDEsheetTracker`](https://github.com/sujalshekhar/StriverSDEsheetTracker). All tracking workflows, IndexedDB persistence, spaced repetition, CP integration, Markdown journal, and analytics are independently implemented for DSA HQ.
