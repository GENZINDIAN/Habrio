// What the AI should know, and the price, for a provider category or for one of its services.
export const knowledgeForm = (x) => ({ ai_context: x.ai_context || '', pricing_policy: x.pricing_policy || '' });

export function Knowledge({ value, onChange }) {
  return (
    <>
      <label className="field"><span>What Habrio should know and how to talk here</span><textarea rows={3} value={value.ai_context} onChange={(e) => onChange({ ...value, ai_context: e.target.value })} /></label>
      <label className="field"><span>Pricing policy (shown to residents on the booking card)</span><textarea rows={2} value={value.pricing_policy} onChange={(e) => onChange({ ...value, pricing_policy: e.target.value })} /></label>
    </>
  );
}
