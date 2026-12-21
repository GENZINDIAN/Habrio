// Editing a booking card. A fulfilment mechanism has a whole standard card; a provider category adds its own details and
// may change the standard ones. Both pages use these two editors, and server/lib/cards.js puts the card together.
import { FIELD_TYPES, LEVELS } from '../../../server/lib/cards.js';

/** Details as the editor holds them (answers as text, one per line), and back. */
export const fieldsIn = (card) => (card || []).map((f) => ({ ...f, optionsText: (f.options || []).join('\n') }));
export const fieldsOut = (fields) => fields.map(({ optionsText = '', ...f }) => ({
  ...f, key: f.key || f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40), options: optionsText.split('\n').map((s) => s.trim()).filter(Boolean),
}));

const ANSWERS = { choice: 'Answers to choose from, one per line', text: 'Quick answers to tap, one per line (optional)', items: 'Usual ones to tap, one per line (optional)' };

export function LevelSelect({ label, value, onChange, standard }) {
  return (
    <select className={`lvl-select ${value || standard}`} aria-label={`Level of ${label}`} title={LEVELS[value || standard].explain} value={value || ''} onChange={(e) => onChange(e.target.value)}>
      {standard && <option value="">Standard ({LEVELS[standard].label.toLowerCase()})</option>}
      {Object.entries(LEVELS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}
    </select>
  );
}

/** A list of whole details. `fixed` are the keys the app itself knows (the day, the time…): switched off rather than removed. */
export function CardFieldsEditor({ value, onChange, fixed = [] }) {
  const set = (i, patch) => onChange(value.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i, d) => {
    if (i + d < 0 || i + d >= value.length) return;
    const next = [...value];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div>
      {value.map((f, i) => (
        <div key={i} className="field-row">
          <div className="row">
            <input aria-label="Question" placeholder="What to ask, e.g. How many rooms?" value={f.label} onChange={(e) => set(i, { label: e.target.value })} />
            <button type="button" className="icon-btn" onClick={() => move(i, -1)} title="Up">↑</button>
            <button type="button" className="icon-btn" onClick={() => move(i, 1)} title="Down">↓</button>
            {!fixed.includes(f.key) && <button type="button" className="icon-btn danger" onClick={() => onChange(value.filter((_, j) => j !== i))} title="Remove">✕</button>}
          </div>
          <div className="row">
            <LevelSelect label={f.label} value={f.level} onChange={(level) => set(i, { level })} />
            <select aria-label={`Type of ${f.label}`} value={f.type} disabled={fixed.includes(f.key)} onChange={(e) => set(i, { type: e.target.value })}>
              {Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          {ANSWERS[f.type] && f.level !== 'off' && <textarea rows={f.optionsText ? Math.min(6, f.optionsText.split('\n').length + 1) : 1} aria-label={`Answers for ${f.label}`} placeholder={ANSWERS[f.type]} value={f.optionsText || ''} onChange={(e) => set(i, { optionsText: e.target.value })} />}
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => onChange([...value, { key: '', label: '', type: 'text', level: 'optional', optionsText: '' }])}>+ Add a detail</button>
    </div>
  );
}

/** A category's changes to the standard card of its mechanism: the wording and the level of each detail. */
export function StandardChanges({ standard, changes, onChange }) {
  const set = (key, patch) => onChange(changes.some((c) => c.key === key) ? changes.map((c) => (c.key === key ? { ...c, ...patch } : c)) : [...changes, { key, ...patch }]);
  return standard.map((f) => {
    const own = changes.find((c) => c.key === f.key) || {};
    return (
      <div key={f.key} className="row std-row">
        <input aria-label={`Wording of ${f.label}`} placeholder={f.label} value={own.label || ''} onChange={(e) => set(f.key, { label: e.target.value })} />
        <LevelSelect label={f.label} value={own.level} standard={f.level} onChange={(level) => set(f.key, { level })} />
      </div>
    );
  });
}
