import { useMemo, useRef, useState } from 'react';
import { Download, Search, Upload, UserPlus, Users } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { useAuth } from '../auth.jsx';
import { errorText } from '../lib/api.js';
import { downloadFile, membersFromCSV, toCSV } from '../lib/csv.js';
import { MemberTable } from '../components/MemberTable.jsx';
import { Button, Empty, Sheet } from '../components/ui.jsx';
import { filterMembers } from './Today.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'expiring', label: 'Expiring' },
  { id: 'expired', label: 'Expired' },
  { id: 'pending', label: 'Pending' },
];

export function useCsvImport() {
  const { importMembers, members } = useStore();
  const { toast } = useActions();
  const input = useRef(null);
  const [report, setReport] = useState(null);
  const pick = () => input.current?.click();
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { rows, problems, notes } = membersFromCSV(await file.text(), members);
      if (!rows.length && !problems.length) throw new Error('No member rows found under the header.');
      const result = rows.length ? await importMembers(rows) : { imported: 0, problems: [] };
      const skipped = [...problems, ...(result.problems ?? [])];
      if (skipped.length || notes.length) {
        setReport({ file: file.name, imported: result.imported, skipped, notes });
      } else {
        toast(`Imported ${result.imported} ${result.imported === 1 ? 'member' : 'members'} from ${file.name}.`, 'good');
      }
    } catch (err) {
      toast(`Could not import ${file.name}: ${errorText(err)}`, 'bad');
    }
  };
  const element = (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={onFile} />
      <Sheet open={Boolean(report)} onClose={() => setReport(null)} title="Import report" labelledBy="import-report"
        footer={<Button variant="primary" onClick={() => setReport(null)}>Done</Button>}>
        {report && (
          <div className="stack import-report">
            <p>
              <strong>{report.imported} {report.imported === 1 ? 'member' : 'members'} imported</strong> from {report.file}
              {report.skipped.length ? `, ${report.skipped.length} skipped.` : '.'}
            </p>
            {report.skipped.length > 0 && (
              <section>
                <h3>Not imported: fix these rows and import the file again</h3>
                <ul>{report.skipped.map((p) => <li key={p}>{p}</li>)}</ul>
              </section>
            )}
            {report.notes.length > 0 && (
              <section>
                <h3>Imported, with a change</h3>
                <ul>{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              </section>
            )}
            {report.skipped.some((p) => p.includes('Excel changed the phone')) && (
              <p className="form-meta">
                Excel turns long phone numbers into numbers like 9.19547E+11 and loses digits. Before typing them again, select the phone column,
                choose Format Cells → Text, then save as CSV.
              </p>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
  return { pick, element };
}

export default function Members() {
  const { members } = useStore();
  const { openMember } = useActions();
  const isOwner = useAuth().user.role === 'owner';
  const today = useToday();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const csv = useCsvImport();

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, filterMembers(members, f.id, today).length])), [members, today]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return filterMembers(members, filter, today).filter((m) => !q
      || m.name.toLowerCase().includes(q)
      || m.member_id.toLowerCase().includes(q)
      || (digits.length >= 3 && m.phone.includes(digits)));
  }, [members, filter, query, today]);

  const exportCsv = () => downloadFile(`members-${today}.csv`, toCSV(members));

  return (
    <section className="card" aria-label="Members">
      {csv.element}
      <header className="card-head wrap">
        <p className="card-count">{members.length} {members.length === 1 ? 'member' : 'members'}{filter !== 'all' || query ? ` · showing ${list.length}` : ''}</p>
        <div className="head-actions">
          {isOwner && <Button size="sm" icon={Upload} onClick={csv.pick}>Import CSV</Button>}
          {isOwner && <Button size="sm" icon={Download} onClick={exportCsv} disabled={!members.length}>Export CSV</Button>}
        </div>
      </header>
      {members.length > 0 && (
        <div className="toolbar">
          <label className="search">
            <Search size={18} aria-hidden="true" />
            <span className="sr-only">Search members</span>
            <input type="search" placeholder="Search name, phone or ID" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="chips" role="group" aria-label="Filter members">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className={`chip ${filter === f.id ? 'on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label} <span className="num">{counts[f.id]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!members.length ? (
        <Empty icon={Users} title="Your member list is empty"
          action={<div className="empty-actions"><Button variant="primary" icon={UserPlus} onClick={() => openMember()}>Add member</Button>{isOwner && <Button icon={Upload} onClick={csv.pick}>Import CSV</Button>}</div>}>
          Import a members CSV with the same columns as the export, or add members one at a time.
        </Empty>
      ) : list.length ? (
        <MemberTable members={list} today={today} defaultSort={{ key: 'name', dir: 'asc' }} caption="Members" />
      ) : (
        <Empty icon={Search} title="No matching members">
          Nobody matches “{query}”{filter !== 'all' ? ` in ${FILTERS.find((f) => f.id === filter).label.toLowerCase()}` : ''}. Try a shorter name or the last digits of the phone.
        </Empty>
      )}
    </section>
  );
}
