import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Api } from '../api';
import type { AuditRow, Finding, Summary, TimeRecord, User } from '../types';
import { FindingItem, Stat, Ticker, TopBar } from '../components/Chrome';
import { fmtDate, fmtDur, fmtTime, toCsv, toLocalInput } from '../format';

type Tab = 'records' | 'compliance' | 'audit' | 'employees' | 'add';
type ComplianceRow = { user: { id: number; name: string }; summary: Summary; findings: Finding[] };
type Edit = { id: number | null; user_id: number; start: string; end: string; reason: string };

const ACTION_LABEL: Record<string, string> = {
  'record.start': 'Začetek dela', 'record.stop': 'Konec dela', 'record.update': 'Popravek evidence',
  'record.delete': 'Izbris evidence', 'record.create': 'Ročni vnos', 'user.create': 'Nov uporabnik',
  'auth.login': 'Prijava', 'auth.login_failed': 'Neuspela prijava'
};

export function AdminView({ user, api, onLogout }: { user: User; api: Api; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('records');
  const [records, setRecords] = useState<TimeRecord[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [compliance, setCompliance] = useState<ComplianceRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [filter, setFilter] = useState('all');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'employee', weekly_hours: 40 });

  const load = useCallback(async () => {
    try {
      const [r, u, c, a] = await Promise.all([
        api.get<TimeRecord[]>('/records'), api.get<User[]>('/users'),
        api.get<ComplianceRow[]>('/reports/compliance'), api.get<AuditRow[]>('/reports/audit')
      ]);
      setRecords(r); setUsers(u); setCompliance(c); setAudit(a);
    } catch (e) { setErr((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3000); };
  const employees = users.filter(u => u.role === 'employee');
  const filtered = records.filter(r => filter === 'all' || r.user_id === Number(filter));
  const totalH = records.reduce((a, r) => r.end_time ? a + (new Date(r.end_time).getTime() - new Date(r.start_time).getTime()) : a, 0) / 3_600_000;
  const violations = useMemo(() => compliance.flatMap(c => c.findings.filter(f => f.severity === 'violation')).length, [compliance]);
  const flagged = useMemo(() => new Set(compliance.flatMap(c => c.findings.flatMap(f => f.recordIds))), [compliance]);

  function exportCsv() {
    const blob = new Blob([toCsv(filtered)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `evidenca_dela_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    flash('✓ CSV IZVOŽEN');
  }

  async function saveEdit() {
    if (!edit) return;
    setErr('');
    const body = { start_time: new Date(edit.start).toISOString(), end_time: edit.end ? new Date(edit.end).toISOString() : null, reason: edit.reason };
    try {
      if (edit.id) await api.put(`/records/${edit.id}`, body);
      else await api.post('/records', { ...body, user_id: edit.user_id });
      setEdit(null); flash('Shranjeno v revizijsko sled'); load();
    } catch (e) { setErr((e as Error).message); }
  }

  async function remove(id: number) {
    const reason = prompt('Razlog za izbris (obvezno, zapiše se v revizijsko sled):');
    if (!reason) return;
    try { await api.del(`/records/${id}`, { reason }); flash('Izbrisano'); load(); }
    catch (e) { setErr((e as Error).message); }
  }

  async function addUser() {
    try {
      await api.post('/users', { ...newUser, weekly_hours: Number(newUser.weekly_hours) });
      setNewUser({ name: '', email: '', password: '', role: 'employee', weekly_hours: 40 });
      flash('Zaposleni dodan'); load();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div className="page">
      <TopBar admin name={user.name} onLogout={onLogout} />
      <Ticker />
      <main className="wrap" style={{ maxWidth: 1150 }}>
        <h1 className="h-xl su">Nadzorna plošča</h1>
        <div className="stats">
          <Stat value={employees.length} label="Zaposlenih" />
          <Stat value={records.length} label="Zapisov" accent />
          <Stat value={`${totalH.toFixed(0)}h`} label="Skupaj ur" />
          <Stat value={violations} label="Kršitev ZDR-1" />
        </div>
        {err && <div className="err">{err}</div>}
        <nav className="tabs">
          {([['records', 'Evidence'], ['compliance', `Skladnost${violations ? ` (${violations})` : ''}`], ['audit', 'Revizijska sled'], ['employees', 'Zaposleni'], ['add', 'Dodaj zaposlenega']] as [Tab, string][])
            .map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </nav>

        {tab === 'records' && <section className="tabpanel">
          <div className="toolbar">
            <select className="input sm" style={{ width: 'auto' }} value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="all">Vsi zaposleni</option>
              {employees.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <button className="btn sm" onClick={exportCsv}>Izvozi CSV</button>
            <button className="btn sm acid" onClick={() => setEdit({ id: null, user_id: employees[0]?.id ?? 0, start: '', end: '', reason: '' })}>Ročni vnos</button>
            {msg && <span className="ok">{msg}</span>}
            <span className="count">{filtered.length} zapisov</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>#</th><th>Zaposleni</th><th>Datum</th><th>Začetek</th><th>Konec</th><th>Trajanje</th><th></th></tr></thead>
              <tbody>{filtered.map(r => (
                <tr key={r.id}>
                  <td>{r.id}{flagged.has(r.id) && <span title="Vključeno v ugotovitev skladnosti" style={{ color: 'var(--blood)' }}> ⚠</span>}</td>
                  <td className="name">{r.name}</td>
                  <td>{fmtDate(r.start_time)}</td>
                  <td className="start">{fmtTime(r.start_time)}</td>
                  <td>{r.end_time ? fmtTime(r.end_time) : <span className="live">v delu</span>}</td>
                  <td>{r.end_time ? <span className="dur">{fmtDur(r.start_time, r.end_time)}</span> : '—'}</td>
                  <td style={{ display: 'flex', gap: 6 }}>
                    <button className="btn sm" onClick={() => setEdit({ id: r.id, user_id: r.user_id, start: toLocalInput(r.start_time), end: toLocalInput(r.end_time), reason: '' })}>Uredi</button>
                    <button className="btn sm blood" onClick={() => remove(r.id)}>✕</button>
                  </td>
                </tr>))}
              </tbody>
            </table>
            {filtered.length === 0 && <div className="empty">Ni zapisov</div>}
          </div>
        </section>}

        {tab === 'compliance' && <section className="tabpanel">
          <div className="toolbar"><span className="sub" style={{ margin: 0 }}>Preverjanje po ZDR-1: max 10 h/dan · 12 h dnevnega počitka · 24 h tedenskega počitka · nadure 8 h/teden, 20 h/mesec, 170 h/leto · odmor 30 min</span></div>
          {compliance.map(c => (
            <div key={c.user.id}>
              <div className="toolbar" style={{ background: '#fff' }}>
                <b className="panel-title">{c.user.name}</b>
                <span className="sub" style={{ margin: 0 }}>Ta teden: {c.summary.weekHours} h · Skupaj: {c.summary.totalHours} h{c.summary.openRecords ? ` · Odprte: ${c.summary.openRecords}` : ''}</span>
                <span className="count">{c.findings.length ? `${c.findings.length} ugotovitev` : 'Skladno'}</span>
              </div>
              {c.findings.map((f, i) => <FindingItem key={i} f={f} />)}
            </div>
          ))}
          {compliance.length === 0 && <div className="empty">Ni zaposlenih</div>}
        </section>}

        {tab === 'audit' && <section className="tabpanel">
          <div className="toolbar"><span className="sub" style={{ margin: 0 }}>Vsaka sprememba je zapisana (kdo, kdaj, kaj, stanje prej/potem, razlog). Zapisov ni mogoče spreminjati.</span></div>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Čas</th><th>Kdo</th><th>Dejanje</th><th>Objekt</th><th>Sprememba</th><th>Razlog</th></tr></thead>
              <tbody>{audit.map(a => (
                <tr key={a.id}>
                  <td>{fmtDate(a.created_at)} {fmtTime(a.created_at)}</td>
                  <td className="name">{a.actor_name ?? '—'}</td>
                  <td>{ACTION_LABEL[a.action] ?? a.action}</td>
                  <td>{a.entity_id ? `#${a.entity_id}` : '—'}</td>
                  <td className="diff">{a.action === 'record.update' && a.before && a.after
                    ? <><del>{fmtTime(String(a.before.start_time))}–{a.before.end_time ? fmtTime(String(a.before.end_time)) : '…'}</del> → <ins>{fmtTime(String(a.after.start_time))}–{a.after.end_time ? fmtTime(String(a.after.end_time)) : '…'}</ins></>
                    : ''}</td>
                  <td style={{ whiteSpace: 'normal', fontFamily: 'var(--body)' }}>{a.reason ?? ''}</td>
                </tr>))}
              </tbody>
            </table>
            {audit.length === 0 && <div className="empty">Prazno</div>}
          </div>
        </section>}

        {tab === 'employees' && <section className="tabpanel">
          {employees.map(u => {
            const c = compliance.find(x => x.user.id === u.id);
            return (
              <div key={u.id} className="toolbar" style={{ background: '#fff', padding: '18px 24px' }}>
                <div><b className="panel-title">{u.name}</b><div className="sub" style={{ marginTop: 0 }}>{u.email} · {u.weekly_hours} h/teden</div></div>
                <span className="count">{c ? `${c.summary.weekHours} h ta teden · ${c.findings.length} ugotovitev` : ''}</span>
              </div>
            );
          })}
        </section>}

        {tab === 'add' && <section className="tabpanel" style={{ padding: 32 }}>
          <div className="grid2" style={{ maxWidth: 700 }}>
            {([['name', 'Ime in priimek', 'text'], ['email', 'E-naslov', 'email'], ['password', 'Geslo (min. 8 znakov)', 'password'], ['weekly_hours', 'Pogodbene ure na teden', 'number']] as const).map(([k, l, t]) => (
              <div key={k}><label className="label">{l}</label><input className="input" type={t} value={newUser[k]} onChange={e => setNewUser(p => ({ ...p, [k]: e.target.value }))} /></div>
            ))}
            <div><label className="label">Vloga</label>
              <select className="input" value={newUser.role} onChange={e => setNewUser(p => ({ ...p, role: e.target.value }))}><option value="employee">Zaposleni</option><option value="admin">Admin</option></select></div>
          </div>
          <div style={{ marginTop: 24, display: 'flex', gap: 16, alignItems: 'center' }}>
            <button className="btn" onClick={addUser}>DODAJ →</button>{msg && <span className="ok">{msg}</span>}
          </div>
        </section>}
      </main>

      {edit && <div className="modal-bg" onClick={e => e.target === e.currentTarget && setEdit(null)}>
        <div className="box big modal" role="dialog" aria-label="Urejanje evidence">
          <h2 style={{ font: '800 26px var(--body)', letterSpacing: '-.02em', marginBottom: 16 }}>{edit.id ? `Popravek #${edit.id}` : 'Ročni vnos'}</h2>
          {err && <div className="err">{err}</div>}
          {!edit.id && <><label className="label">Zaposleni</label>
            <select className="input" value={edit.user_id} onChange={e => setEdit({ ...edit, user_id: Number(e.target.value) })} style={{ marginBottom: 14 }}>
              {employees.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></>}
          <div className="grid2">
            <div><label className="label">Začetek</label><input className="input" type="datetime-local" value={edit.start} onChange={e => setEdit({ ...edit, start: e.target.value })} /></div>
            <div><label className="label">Konec</label><input className="input" type="datetime-local" value={edit.end} onChange={e => setEdit({ ...edit, end: e.target.value })} /></div>
          </div>
          <label className="label" style={{ marginTop: 14 }}>Razlog (obvezno — zapiše se v revizijsko sled)</label>
          <textarea className="input" rows={3} value={edit.reason} onChange={e => setEdit({ ...edit, reason: e.target.value })} placeholder="npr. Delavec je pozabil zaključiti delo, odšel ob 16:00 (potrdil vodja)" />
          <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
            <button className="btn acid" onClick={saveEdit} disabled={edit.reason.trim().length < 5 || !edit.start}>Shrani</button>
            <button className="btn" onClick={() => { setEdit(null); setErr(''); }}>Prekliči</button>
          </div>
        </div>
      </div>}
    </div>
  );
}
