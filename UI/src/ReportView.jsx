import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, ListChecks, Search } from 'lucide-react';

const pageSize = 50;

export default function ReportView({ report }) {
  const [active, setActive] = useState('DEL Missing');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { columns, rows } = report[active];
  const term = query.trim().toLowerCase();
  const filtered = term
    ? rows.filter(row => row.some(cell => String(cell ?? '').toLowerCase().includes(term)))
    : rows;
  const start = page * pageSize;
  const displayed = filtered.slice(start, start + pageSize);
  const statusColumn = columns.findIndex(column => column === 'Status' || column === 'Mapping Status');

  return (
    <section className="card report-view" id="del-report" tabIndex={-1} aria-labelledby="del-report-title">
      <div className="card-title report-title">
        <span className="section-icon output-icon"><ListChecks size={20} /></span>
        <div><h2 id="del-report-title">DEL report</h2><p>Review the results from this run.</p></div>
      </div>
      <div className="report-controls">
        <div className="report-tabs" role="group" aria-label="Report sections">
          {Object.keys(report).map(section => (
            <button type="button" key={section} aria-pressed={active === section} onClick={() => {
              setActive(section);
              setQuery('');
              setPage(0);
            }}>{section}</button>
          ))}
        </div>
        <label className="report-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search report" placeholder={`Search ${active.toLowerCase()}…`}
            value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        </label>
      </div>
      {displayed.length ? (
        <div className="report-table-wrap" role="region" aria-label={`${active} table`} tabIndex={0}>
          <table aria-label={active}>
            <thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
            <tbody>{displayed.map((row, index) => (
              <tr key={start + index}>
                {row.map((cell, column) => (
                  <td key={columns[column]}>{column === statusColumn && cell
                    ? <span className={`report-state ${String(cell).startsWith('Missing') ? 'missing' : cell === 'Mapped' ? 'mapped' : ''}`}>{cell}</span>
                    : (cell ?? '—')}</td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <p className="report-empty" role="status">
          {term ? 'No rows match your search.' : active === 'DEL Missing' ? 'All checked targets were found in the DEL.' : 'No rows in this section.'}
        </p>
      )}
      {filtered.length > 0 && (
        <div className="report-pagination">
          <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length} rows</span>
          {filtered.length > pageSize && <div>
            <button type="button" aria-label="Previous report page" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
            <button type="button" aria-label="Next report page" disabled={start + pageSize >= filtered.length} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
          </div>}
        </div>
      )}
    </section>
  );
}
