// Question ideas ("flow steps") the admin writes per provider category or query type (subcategory).
// They are hints for the concierge AI, which asks them naturally and only when the answer is still unknown.
import { bad, str } from './http.js';

const STEP_INPUTS = ['options', 'text', 'photo', 'catalog'];

export function validFlow(flow) {
  if (!Array.isArray(flow)) return [];
  const ids = new Set();
  return flow.slice(0, 8).map((s, i) => {
    const question = str(s.question, 200);
    if (!question) throw bad(`Flow step ${i + 1} needs a question`);
    let id = str(s.id, 40).toLowerCase().replace(/[^a-z0-9_]/g, '_') || `step_${i + 1}`;
    while (ids.has(id)) id += '_';
    ids.add(id);
    const input = STEP_INPUTS.includes(s.input) ? s.input : 'options';
    const options = (Array.isArray(s.options) ? s.options : [])
      .map((o) => ({ label: str(o.label ?? o, 60), description: str(o.description, 120) }))
      .filter((o) => o.label).slice(0, 6);
    return { id, question, context: str(s.context, 1000), input, options, required: s.required !== false };
  });
}
