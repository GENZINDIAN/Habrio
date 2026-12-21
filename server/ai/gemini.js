// The only file that talks to Gemini. To switch AI provider later, replace callGeminiJSON
// with another function that takes the same input and returns parsed JSON.
// Two ways to reach Gemini (see .env.example): Vertex AI on a Google Cloud project (VERTEX_PROJECT),
// or the Gemini API with a key (GEMINI_API_KEY). The request and answer are the same for both.
import fs from 'node:fs';
import { JWT, UserRefreshClient } from 'google-auth-library';
import { config } from '../config.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

let vertexAuth;

/**
 * The Google login for Vertex AI: from VERTEX_CREDENTIALS_JSON when set (a service account key as JSON, or that JSON
 * in base64; how the hosted version gets it), otherwise from the file at VERTEX_CREDENTIALS.
 */
function readCredentials() {
  const inline = config.vertexCredentialsJson;
  if (inline) {
    try {
      return JSON.parse(inline.startsWith('{') ? inline : Buffer.from(inline, 'base64').toString('utf8'));
    } catch {
      throw new Error('VERTEX_CREDENTIALS_JSON is not a valid service account key (paste the JSON, or the JSON in base64)');
    }
  }
  if (!fs.existsSync(config.vertexCredentials)) {
    throw new Error(`No Google Cloud login for Vertex AI at ${config.vertexCredentials}: run \`npm run vertex:login\``);
  }
  return JSON.parse(fs.readFileSync(config.vertexCredentials, 'utf8'));
}

/** URL and headers for one generateContent call, for whichever connection is set up. */
async function endpoint() {
  const model = encodeURIComponent(config.geminiModel);
  if (config.aiProvider === 'vertex') {
    if (!vertexAuth) {
      // Only the two kinds of login Habrio needs, each with its own client: a gcloud user login
      // (`npm run vertex:login`) or a service account key. Anything else is refused.
      const cred = readCredentials();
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

// A healthy call takes 2–5 s. A stalled one is cut off early so the one retry still fits in the message's time budget.
const CALL_TIMEOUT_MS = Number(process.env.AI_CALL_TIMEOUT_MS) || 15000;
// Nine calls in ten answer within 4 s. One that has not answered by this time has usually stalled: a second one
// starts alongside it and whichever answers first is used (the other is cancelled).
const HEDGE_MS = Number(process.env.AI_HEDGE_MS) || 7000;
const RETRYABLE = /error (429|5\d\d)|timeout|aborted|fetch failed|valid JSON|returned no text/i;

/**
 * Ask Gemini for a JSON answer. At most two attempts: a second one starts when the first fails quickly (overloaded
 * model, rate limit, network hiccup, a half-finished answer) or has not answered after HEDGE_MS.
 * @param {{system: string, parts: Array<{text?: string, inlineData?: {mimeType: string, data: string}}>, temperature?: number, deadline?: number}} input
 *   deadline: time (ms since epoch) by which the whole answer must be back, so a resident never waits on a hung model
 * @returns {Promise<object>} parsed JSON
 */
export async function callGeminiJSON(input) {
  const cancel = new AbortController();
  const timeLeft = () => (input.deadline ?? Infinity) - Date.now();
  try {
    return await new Promise((resolve, reject) => {
      let running = 0;
      let second = false;
      let done = false;
      let timer = null;
      const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
      const attempt = () => {
        running++;
        callOnce({ ...input, signal: cancel.signal }).then((v) => finish(resolve, v), (err) => {
          running--;
          if (done) return;
          if (!second && RETRYABLE.test(err.message) && timeLeft() >= 6000) {
            second = true;
            setTimeout(attempt, 700);
          } else if (running === 0) finish(reject, err);
        });
      };
      attempt();
      timer = setTimeout(() => {
        if (!done && !second && timeLeft() >= 6000) {
          second = true;
          attempt();
        }
      }, HEDGE_MS);
    });
  } finally {
    cancel.abort(); // the attempt that lost, if one is still running
  }
}

// Routing and chatting do not need long reasoning: a minimal thinking level answers in a second or two instead of five to ten.
// A model that refuses the level asked for gets "low" instead, then none; what worked is remembered for each model.
const thinkingFor = new Map();
const LOWER = { minimal: 'low', low: null, medium: 'low', high: 'low' };

async function callOnce(input) {
  const { system, parts, temperature = 0.3, deadline, signal } = input;
  const { geminiModel: model } = config;
  const thinking = thinkingFor.has(model) ? thinkingFor.get(model) : process.env.AI_THINKING || 'minimal';
  const timeLeft = Math.min(CALL_TIMEOUT_MS, (deadline ?? Infinity) - Date.now());
  if (timeLeft < 1500) throw new Error('AI time budget for this message is used up');
  const { url, headers } = await endpoint();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature, ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}) },
    }),
    signal: signal ? AbortSignal.any([AbortSignal.timeout(timeLeft), signal]) : AbortSignal.timeout(timeLeft),
  });
  if (!res.ok) {
    const body = await res.text();
    let msg = body.slice(0, 400);
    try { msg = JSON.parse(body).error?.message || msg; } catch { /* keep raw text */ }
    // A model that does not know this thinking level: one step down and try again. Several calls can run at the same
    // time, so each one steps down from the level it sent itself.
    if (res.status === 400 && /thinking/i.test(msg) && thinking) {
      thinkingFor.set(model, LOWER[thinking] ?? null);
      return callOnce(input);
    }
    throw new Error(`Gemini error ${res.status}: ${msg}`);
  }
  const data = await res.json();
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error(`Gemini returned no text (finishReason: ${cand?.finishReason || data.promptFeedback?.blockReason || 'unknown'})`);
  const answer = parseLooseJSON(text);
  // One object was asked for: now and then it comes wrapped in a list
  return Array.isArray(answer) && answer.length === 1 && answer[0] && typeof answer[0] === 'object' ? answer[0] : answer;
}

/** JSON, even when the model wraps it in text or code fences. A broken answer throws one known error, which is retried. */
export function parseLooseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    const body = start >= 0 && end > start ? text.slice(start, end + 1) : '';
    // Slips the models really make: a stray quote after a number (0.95"), a comma before a closing bracket
    for (const t of [body, body.replace(/(:\s*-?\d+(?:\.\d+)?)"(?=\s*[,}\]])/g, '$1').replace(/,(?=\s*[}\]])/g, '')]) {
      try {
        if (t) return JSON.parse(t);
      } catch { /* try the next reading */ }
    }
    throw new Error('AI answer was not valid JSON');
  }
}
