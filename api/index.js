// Habrio on Vercel: every /api and /uploads request comes here (see vercel.json) and is handled by the same app
// that runs on your computer (server/app.js). The web apps themselves are static files on Vercel's CDN.
export { default } from '../server/app.js';
