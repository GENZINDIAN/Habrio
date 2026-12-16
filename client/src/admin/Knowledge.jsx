// AI context, pricing and question ideas for a provider category or subcategory.
const INPUTS = { options: 'Tap an option', text: 'Type an answer', photo: 'Upload a photo', catalog: 'Shop menu or list' };

const toText = (options = []) => options.map((o) => (o.description ? `${o.label} | ${o.description}` : o.label)).join('\n');
const fromText = (text = '') => text.split('\n').map((line) => {
  const [label, ...rest] = line.split('|');
  return { label: label.trim(), description: rest.join('|').trim() };
}).filter((o) => o.label);

export const knowledgeForm = (x) => ({
  ai_context: x.ai_context || '',
  pricing_policy: x.pricing_policy || '',
  flow: (x.flow || []).map((s) => ({ ...s, optionsText: toText(s.options) })),
});
export const knowledgeOut = (x) => ({
  ai_context: x.ai_context,
  pricing_policy: x.pricing_policy,
  flow: x.flow.map(({ optionsText, ...s }) => ({ ...s, options: fromText(optionsText) })),
});

export function Knowledge({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const setStep = (i, patch) => set({ flow: value.flow.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i, d) => {
    const flow = [...value.flow];
    if (i + d < 0 || i + d >= flow.length) return;
    [flow[i], flow[i + d]] = [flow[i + d], flow[i]];
    set({ flow });
  };
  return (
    <div>
      <label className="field"><span>AI context: what Habrio should know and how to talk here</span><textarea rows={3} value={value.ai_context} onChange={(e) => set({ ai_context: e.target.value })} /></label>
      <label className="field"><span>Pricing policy (shown to residents on the booking card)</span><textarea rows={2} value={value.pricing_policy} onChange={(e) => set({ pricing_policy: e.target.value })} /></label>
      <div className="muted small">Question ideas. The AI asks them naturally, in any order, and only if the answer is still unknown. It never asks more than the limits on the AI context page.</div>
      {value.flow.map((s, i) => (
        <div key={i} className="field-row">
          <div className="row">
            <b>{i + 1}.</b>
            <input placeholder="Question the resident sees" value={s.question} onChange={(e) => setStep(i, { question: e.target.value })} />
          </div>
          <div className="row">
            <select value={s.input} onChange={(e) => setStep(i, { input: e.target.value })}>{Object.entries(INPUTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <label className="check"><input type="checkbox" checked={s.required !== false} onChange={(e) => setStep(i, { required: e.target.checked })} /> Required</label>
            <button type="button" className="icon-btn" onClick={() => move(i, -1)} title="Up">↑</button>
            <button type="button" className="icon-btn" onClick={() => move(i, 1)} title="Down">↓</button>
            <button type="button" className="icon-btn danger" onClick={() => set({ flow: value.flow.filter((_, j) => j !== i) })} title="Remove">✕</button>
          </div>
          {s.input === 'options' && <textarea rows={3} placeholder="One option per line. Add a description after |" value={s.optionsText} onChange={(e) => setStep(i, { optionsText: e.target.value })} />}
          <input placeholder="AI guidance for this step (optional)" value={s.context || ''} onChange={(e) => setStep(i, { context: e.target.value })} />
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => set({ flow: [...value.flow, { id: `step_${Date.now().toString(36)}`, question: '', input: 'options', required: true, optionsText: '', context: '' }] })}>+ Add question</button>
    </div>
  );
}
