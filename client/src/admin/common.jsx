// Helpers shared by admin pages.
import { useSession } from '../shared/Login.jsx';
import { useLoad } from '../shared/ui.jsx';

export function useSocieties() {
  const { client } = useSession();
  const { data } = useLoad(() => client.get('/admin/societies'));
  return data?.societies || [];
}

export function useCategories() {
  const { client } = useSession();
  const { data, reload } = useLoad(() => client.get('/admin/categories'));
  return { categories: data?.categories || [], reload };
}

/** Simple labelled input bound to form[key]. */
export function Input({ form, setForm, k, label, type = 'text', ...rest }) {
  return (
    <label className="field">
      <span>{label}</span>
      {type === 'textarea'
        ? <textarea rows={rest.rows || 3} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...rest} />
        : <input type={type} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...rest} />}
    </label>
  );
}

export function Check({ form, setForm, k, label }) {
  return (
    <label className="check">
      <input type="checkbox" checked={Boolean(form[k])} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} /> {label}
    </label>
  );
}
