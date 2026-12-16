// Quick check that the AI set up in .env (Vertex AI or a Gemini key) works: `npm run check:ai`
import { config } from '../server/config.js';
import { callGeminiJSON } from '../server/ai/gemini.js';

if (!config.aiProvider) {
  console.error('✗ No AI in .env: set VERTEX_PROJECT (Vertex AI) or GEMINI_API_KEY. The app will still run, using simple keyword matching.');
  process.exit(1);
}
try {
  const t = Date.now();
  const out = await callGeminiJSON({
    system: 'Reply only with JSON: {"ok": true, "said": "<a short hello>"}',
    parts: [{ text: 'Say hello to Habrio.' }],
  });
  console.log(`✓ ${config.aiLabel} answered in ${Date.now() - t} ms:`, out);
} catch (err) {
  console.error(`✗ ${config.aiLabel} call failed:`, err.message);
  process.exit(1);
}
