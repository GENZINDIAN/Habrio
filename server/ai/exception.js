// The exception agent. When the normal flow cannot reach a conclusion (the AI is unsure after its questions,
// the concierge fails, a question would be asked twice), this second, narrower AI call reads the whole
// situation and names ONE next step. The rules then carry it out, so it can never loop or leave the
// resident stuck: every path ends in a booking card, a useful question, a reply, or a custom request.
import { callGeminiJSON } from './gemini.js';
import { resolverPrompt } from './prompts.js';
import { transcript, keywordRoute } from './rules.js';
import { mechanismOf } from './knowledge.js';

const REASONS = {
  no_route: 'No provider category could be chosen from the conversation.',
  unknown_provider_category: 'The chosen provider category no longer exists.',
  concierge_failed: 'The conversation step failed, so the booking details could not be read from the AI.',
  still_unclear_after_questions: 'The resident has already been asked to clarify what they need, and it is still not clear which provider category fits.',
  keywords_found_nothing: 'The AI was unavailable and the keyword match found nothing.',
  no_candidates: 'The AI gave no usable provider categories.',
};

/** @returns {Promise<{action: string, pc?: string, reply?: string, question?: string, options?: Array, brief?: string, why?: string}>} */
export async function resolveException(env, { reason, topic, route, candidates = [], said }) {
  const { catalog } = env;
  const k = keywordRoute(said.join('. '), catalog);
  const lines = new Map();
  const add = (code, note = '') => {
    const pc = catalog.pcByCode.get(code);
    if (!pc || lines.has(code)) return;
    lines.set(code, `${pc.code} | ${pc.name} | ${mechanismOf(catalog, pc).name} | ${String(pc.services || pc.description || '').slice(0, 100)}${note}`);
  };
  for (const c of candidates) add(c.pc?.code || c.pc, ' [candidate]');
  for (const c of k.candidates || []) add(c.pc.code, ' [keyword match]');
  if (route?.pc_code) add(route.pc_code, ' [current route]');

  const stateText = [
    `Resident said, in order: ${said.map((s) => `"${s}"`).join(', ') || '(only photos)'}`,
    topic.last?.reply ? `Habrio last said: "${topic.last.reply}"` : '',
    route ? `Currently routed to: ${route.pc_code} ${route.pc_name}` : 'Not routed yet.',
    `Questions already asked about which service it is: ${topic.routeAsks}`,
    `Conversation:\n${transcript(env.history.slice(-10))}`,
  ].filter(Boolean).join('\n');

  const system = resolverPrompt({
    ctx: env.ctx, society: env.society, recentRequests: env.recentRequests,
    reason: REASONS[reason] || reason, stateText, shortlist: [...lines.values()].join('\n'),
  });
  const raw = await callGeminiJSON({ system, parts: [{ text: `Resident's latest message: ${env.text || '(photo)'}` }], temperature: 0.2, deadline: env.deadline });
  const action = ['route', 'ask', 'proceed', 'custom', 'info'].includes(raw.action) ? raw.action : 'custom';
  const valid = (code) => typeof code === 'string' && catalog.pcByCode.has(code);
  return {
    action,
    pc: valid(raw.pc) ? raw.pc : null,
    reply: typeof raw.reply === 'string' ? raw.reply.slice(0, 500) : '',
    question: typeof raw.question === 'string' ? raw.question.slice(0, 240) : null,
    options: (Array.isArray(raw.options) ? raw.options : []).filter((o) => o?.label).map((o) => ({ label: String(o.label).slice(0, 60), pc: valid(o.pc) ? o.pc : null })).slice(0, 4),
    brief: typeof raw.brief === 'string' ? raw.brief.slice(0, 1500) : null,
    why: typeof raw.why === 'string' ? raw.why.slice(0, 200) : '',
  };
}
