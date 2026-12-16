import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, rupees, fmtDateTime } from '../shared/ui.jsx';
import { useSocieties } from './common.jsx';

export default function Reports() {
  const { client } = useSession();
  const [days, setDays] = useState(30);
  const [societyId, setSocietyId] = useState('');
  const societies = useSocieties();
  const { data, error, loading } = useLoad(() => client.get(`/admin/reports?days=${days}${societyId ? `&societyId=${societyId}` : ''}`), [days, societyId]);

  return (
    <div>
      <div className="page-head">
        <h1>Reports</h1>
        <div className="filters">
          <select value={societyId} onChange={(e) => setSocietyId(e.target.value)}>
            <option value="">All societies</option>
            {societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
        </div>
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <>
          <div className="north-star">
            <div className="ns-v">{data.northStar}</div>
            <div>
              <b>North star: needs solved per active household per month</b>
              <div className="muted small">{data.summary.completed} completed requests ÷ {data.households.active} active households (of {data.households.total} verified), scaled to 30 days</div>
            </div>
          </div>
          <div className="stat-grid wide">
            <Tile label="Requests" value={data.summary.requests} />
            <Tile label="Bookings" value={data.summary.bookings} />
            <Tile label="Booking conversion" value={data.conversion == null ? '–' : `${data.conversion}%`} hint={`${data.chat.service_converted} of ${data.chat.service_suggestions} booking cards shown`} />
            <Tile label="Completion rate" value={data.completionRate == null ? '–' : `${data.completionRate}%`} />
            <Tile label="Custom raised" value={data.summary.custom_raised} />
            <Tile label="Custom delivered" value={data.summary.custom_delivered} />
            <Tile label="Custom declined" value={data.summary.custom_declined} />
            <Tile label="Premium earned" value={rupees(data.summary.premium_earned)} />
            <Tile label="Avg time to resolve" value={data.summary.avg_hours_to_resolve == null ? '–' : `${data.summary.avg_hours_to_resolve} h`} />
            <Tile label="Avg rating" value={data.rating.avg_rating ?? '–'} hint={`${data.rating.ratings} ratings`} />
            <Tile label="Escalations" value={data.escalations} />
            <Tile label="Cancelled" value={data.summary.cancelled} />
            <Tile label="Self-service shown" value={data.chat.self_service_shown} hint={`${data.chat.self_service_to_custom} became custom requests`} />
            <Tile label="Out of scope" value={data.chat.out_of_scope} />
          </div>

          <h2>By category</h2>
          <table className="table">
            <thead><tr><th>Category</th><th>Requests</th><th>Completed</th><th>Avg rating</th></tr></thead>
            <tbody>
              {data.byCategory.map((c) => <tr key={c.category}><td>{c.category}</td><td>{c.requests}</td><td>{c.completed}</td><td>{c.avg_rating ?? '–'}</td></tr>)}
            </tbody>
          </table>

          <h2>Demand gaps</h2>
          <p className="muted small">What residents asked for that no category covered: custom requests, self-service and out-of-scope chats. Repeats are candidates for new categories.</p>
          <table className="table">
            <thead><tr><th>When</th><th>Resident said</th><th>Outcome</th><th>Raised?</th></tr></thead>
            <tbody>
              {data.demandGaps.map((g, i) => (
                <tr key={i}><td className="nowrap">{fmtDateTime(g.created_at)}</td><td>{g.resident_said || g.brief}</td><td>{g.ai_outcome}</td><td>{g.request_id ? '✓' : ''}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

const Tile = ({ label, value, hint }) => (
  <div className="stat"><div className="stat-v">{value ?? 0}</div><div className="stat-l">{label}</div>{hint && <div className="muted tiny">{hint}</div>}</div>
);
