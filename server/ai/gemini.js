// The only file that talks to Gemini. To switch AI provider later, replace callGeminiJSON
// with another function that takes the same input and returns parsed JSON.
// Two ways to reach Gemini (see .env.example): Vertex AI on a Google Cloud project (VERTEX_PROJECT),
// or the Gemini API with a key (GEMINI_API_KEY). The request and answer are the same for both.
import fs from 'node:fs';
import { JWT, UserRefreshClient } from 'google-auth-library';
import { config } from '../config.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

let vertexAuth;
/** URL and headers for one generateContent call, for whichever connection is set up. */
async function endpoint() {
  const model = encodeURIComponent(config.geminiModel);
  if (config.aiProvider === 'vertex') {
    if (!vertexAuth) {
      if (!fs.existsSync(config.vertexCredentials)) {
        throw new Error(`No Google Cloud login for Vertex AI at ${config.vertexCredentials}: run \`npm run vertex:login\``);
      }
      // Only the two kinds of login Habrio needs, each with its own client: a gcloud user login
      // (`npm run vertex:login`) or a service account key. Anything else in the file is refused.
      const cred = JSON.parse(fs.readFileSync(config.vertexCredentials, 'utf8'));
      if (cred.type === 'authorized_user') {
        vertexAuth = new UserRefreshClient({
          clientId: cred.client_id, clientSecret: cred.client_secret, refreshToken: cred.refresh_token,
        });
      } else if (cred.type === 'service_account') {
        vertexAuth = new JWT({
          email: cred.client_email, key: cred.private_key, keyId: cred.private_key_id,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        });
      } else {
        throw new Error(`Unsupported Google login type "${cred.type}" in ${config.vertexCredentials}`);
      }
    }
    const { token } = await vertexAuth.getAccessToken(); // cached and refreshed by the library
    const loc = config.vertexLocation;
    const host = loc === 'global' ? 'aiplatform.googleapis.com' : `${loc}-aiplatform.googleapis.com`;
    return {
      url: `https://${host}/v1/projects/${encodeURIComponent(config.vertexProject)}/locations/${loc}/publishers/google/models/${model}:generateContent`,
      headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': config.vertexProject },
    };
  }
  if (!config.geminiKey) throw new Error('No AI set up: set VERTEX_PROJECT (Vertex AI) or GEMINI_API_KEY in .env');
  return { url: `${API}/${model}:generateContent`, headers: { 'x-goog-api-key': config.geminiKey } };
}

const CALL_TIMEOUT_MS = 25000;

/**
 * Ask Gemini for a JSON answer.
 * @param {{system: string, parts: Array<{text?: string, inlineData?: {mimeType: string, data: string}}>, temperature?: number, deadline?: number}} input
 *   deadline: time (ms since epoch) by which the whole answer must be back, so a resident never waits on a hung model
 * @returns {Promise<object>} parsed JSON
 */
export async function callGeminiJSON(input) {
  try {
    return await callOnce(input);
  } catch (err) {
    // One quick retry for the usual blips: overloaded model, rate limit, network hiccup, a half-finished answer
    const timeLeft = (input.deadline ?? Infinity) - Date.now();
    if (timeLeft < 6000 || !/error (429|5\d\d)|timeout|aborted|fetch failed|valid JSON|returned no text/i.test(err.message)) throw err;
    await new Promise((r) => setTimeout(r, 700));
    return callOnce(input);
  }
}

// Routing and chatting do not need long reasoning: a minimal thinking level answers in a second or two instead of five to ten.
let thinkingWorks = true;

async function callOnce({ system, parts, temperature = 0.3, thinking = process.env.AI_THINKING || 'minimal', deadline }) {
  const timeLeft = Math.min(CALL_TIMEOUT_MS, (deadline ?? Infinity) - Date.now());
  if (timeLeft < 1500) throw new Error('AI time budget for this message is used up');
  const { url, headers } = await endpoint();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature, ...(thinking && thinkingWorks ? { thinkingConfig: { thinkingLevel: thinking } } : {}) },
    }),
    signal: AbortSignal.timeout(timeLeft),
  });
  if (!res.ok) {
    const body = await res.text();
    let msg = body.slice(0, 400);
    try { msg = JSON.parse(body).error?.message || msg; } catch { /* keep raw text */ }
    // A model that does not know the thinking setting: stop sending it and try again plainly
    if (res.status === 400 && /thinking/i.test(msg) && thinkingWorks) {
      thinkingWorks = false;
      return callOnce({ system, parts, temperature, thinking, deadline });
    }
    throw new Error(`Gemini error ${res.status}: ${msg}`);
  }
  const data = await res.json();
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error(`Gemini returned no text (finishReason: ${cand?.finishReason || data.promptFeedback?.blockReason || 'unknown'})`);
  return parseLooseJSON(text);
}

/** JSON, even when the model wraps it in text or code fences. A broken answer throws one known error, which is retried. */
function parseLooseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    try {
      if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    } catch { /* fall through */ }
    throw new Error('AI answer was not valid JSON');
  }
}
