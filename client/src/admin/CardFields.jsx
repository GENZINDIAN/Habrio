// Editor for booking card fields, used by provider categories (their card) and fulfilment mechanisms
// (fields every category of that mechanism needs).
export const FIELD_TYPES = { text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', choice: 'Choice', items: 'Items list', photo: 'Photos' };
export const FIELD_KINDS = { detail: 'Ask in chat if unknown', extra: 'Optional: on the card only', when: 'Time: tap on the card', card: 'Tap on the card only' };

/** Fields as the editor holds them (choice options as text, one per line) and back. */
export const fieldsIn = (schema) => (schema || []).map((f) => ({ ...f, optionsText: (f.options || []).join('\n') }));
export const fieldsOut = (fields) => fields.map(({ optionsText, ...f }) => ({ ...f, options: f.type === 'choice' ? (optionsText || '').split('\n').map((s) => s.trim()).filter(Boolean) : undefined }));

export function CardFieldsEditor({ value, onChange }) {
  const setField = (i, patch) => onChange(value.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i, d) => {
    const arr = [...value];
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    onChange(arr);
  };
  return (
    <div>
      {value.map((f, i) => (
        <div key={i} className="field-row">
          <div className="row">
            <input placeholder="key" value={f.key} onChange={(e) => setField(i, { key: e.target.value })} style={{ maxWidth: 130 }} />
            <input placeholder="Label" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} />
          </div>
          <div className="row">
            <select value={f.type} onChange={(e) => setField(i, { type: e.target.value })}>{Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <label className="check"><input type="checkbox" checked={Boolean(f.required)} onChange={(e) => setField(i, { required: e.target.checked })} /> Required</label>
            <select value={f.kind || 'detail'} onChange={(e) => setField(i, { kind: e.target.value })} title="How the chat treats this field">{Object.entries(FIELD_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button type="button" className="icon-btn" onClick={() => move(i, -1)} title="Up">↑</button>
            <button type="button" className="icon-btn" onClick={() => move(i, 1)} title="Down">↓</button>
            <button type="button" className="icon-btn danger" onClick={() => onChange(value.filter((_, j) => j !== i))} title="Remove">✕</button>
          </div>
          {f.type === 'choice' && <textarea rows={3} placeholder="Options, one per line" value={f.optionsText || ''} onChange={(e) => setField(i, { optionsText: e.target.value })} />}
        </div>
      ))}
      <button type="button" className="btn ghost" onClick={() => onChange([...value, { key: `field_${value.length + 1}`, label: 'New field', type: 'text', required: false, kind: 'detail', optionsText: '' }])}>+ Add field</button>
    </div>
  );
}
