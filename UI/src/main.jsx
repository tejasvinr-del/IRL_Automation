import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownToLine, ArrowRight, Check, ChevronDown, CircleAlert, FileSpreadsheet,
  FileUp, Files, LoaderCircle, LockKeyhole, Workflow, X,
} from 'lucide-react';
import './styles.css';

const inputs = {
  als: { title: 'ALS export', help: 'Rave workbook, XML, or a ZIP containing one ALS export', accept: '.xls,.xlsx,.xlsm,.xml,.zip' },
  irl: { title: 'IRL mapping reference', help: 'CSV or Excel with FormID or CRF names and target domains', accept: '.csv,.xls,.xlsx,.xlsm' },
  del: { title: 'DEL reference', help: 'Target variable dictionary for the study report', accept: '.csv,.xls,.xlsx,.xlsm' },
};
const plannedOutputs = [
  ['CDMS specification', 'Excel'],
  ['IRL Mapping', 'ZIP'],
  ['Study & DEL report', 'Excel'],
];

function FilePicker({ id, spec, file, disabled, onChange }) {
  return (
    <div className="picker">
      <div className="picker-heading"><label htmlFor={id}>{spec.title}</label></div>
      <p id={`${id}-help`} className="field-help">{spec.help}</p>
      <div className={`file-zone ${file ? 'has-file' : ''}`}>
        <input id={id} type="file" accept={spec.accept} disabled={disabled} aria-describedby={`${id}-help`}
          onChange={event => {
            const [chosen] = event.target.files;
            if (chosen) onChange(chosen);
            event.target.value = '';
          }} />
        <div className="file-icon">{file ? <Check size={18} /> : <FileUp size={18} />}</div>
        <div className="file-caption">
          <div className="file-name" title={file?.name}>{file?.name ?? 'Choose file'}</div>
          <span>{file ? 'Click to replace' : spec.accept.split(',').join('  ·  ')}</span>
        </div>
        {file && <button className="remove-file" type="button" disabled={disabled}
          aria-label={`Clear ${spec.title}`} onClick={() => onChange(null)}><X size={16} /></button>}
      </div>
    </div>
  );
}

function downloadFile(file) {
  const url = URL.createObjectURL(new Blob([file.data], {
    type: file.name.endsWith('.zip') ? 'application/zip' :
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function App() {
  const [files, setFiles] = useState({});
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [logs, setLogs] = useState([]);
  const [busy, setBusy] = useState(false);
  const activeWorker = useRef(null);
  const artifacts = result?.artifacts ?? [];

  useEffect(() => () => activeWorker.current?.terminate(), []);

  function clearResults() {
    setResult(null);
    setError('');
    setStatus('');
    setLogs([]);
  }

  function submit(event) {
    event.preventDefault();
    if (activeWorker.current) return;
    clearResults();
    for (const [key, spec] of Object.entries(inputs)) {
      const file = files[key];
      if (!file || !spec.accept.split(',').some(ext => file.name.toLowerCase().endsWith(ext))) {
        setError(file
          ? `Choose a supported file for ${spec.title}: ${spec.accept.split(',').join(', ')}.`
          : `Choose the ${spec.title} to continue.`);
        document.getElementById(key)?.focus();
        return;
      }
    }
    const worker = new Worker(new URL('./mapping.worker.js', import.meta.url), { type: 'module' });
    activeWorker.current = worker;
    setBusy(true);
    setStatus('Starting local processing…');
    function done() {
      worker.terminate();
      activeWorker.current = null;
      setBusy(false);
    }
    worker.onmessage = ({ data }) => {
      if (activeWorker.current !== worker) return;
      if (data.type === 'status') setStatus(data.message);
      if (data.type === 'log') setLogs(lines => [...lines, data.message]);
      if (data.type === 'error') {
        setError(data.message);
        setStatus('Run failed');
        done();
      }
      if (data.type === 'result') {
        setResult(data);
        setStatus('Files ready to download');
        done();
      }
    };
    worker.onerror = event => {
      if (activeWorker.current !== worker) return;
      setError(event.message || 'Could not start the local mapping worker.');
      setStatus('Run failed');
      done();
    };
    worker.postMessage({ files });
  }

  function cancel() {
    activeWorker.current?.terminate();
    activeWorker.current = null;
    setBusy(false);
    setStatus('Run cancelled');
  }

  return (
    <>
      <header className="topbar">
        <div className="header-inner">
          <div className="brand"><div className="brand-icon"><Workflow size={23} /></div><div>IRL Mapping<span>Study workspace</span></div></div>
          <div className="local-label"><LockKeyhole size={15} /> Local processing</div>
        </div>
      </header>
      <main className="workspace">
        <div className="page-heading">
          <h1>Generate study mapping</h1>
          <p>Select your ALS, IRL mapping reference, and DEL to generate all three outputs in one run.</p>
        </div>
        <div className="work-grid">
          <form className="card input-card" onSubmit={submit}>
            <div className="card-title"><div className="section-icon"><FileUp size={20} /></div><div><h2>Study inputs</h2><p>All three files are required.</p></div></div>
            <div className="fields-grid">
              {Object.entries(inputs).map(([key, spec]) => <FilePicker key={key} id={key} spec={spec}
                file={files[key]} disabled={busy} onChange={file => {
                  setFiles(previous => ({ ...previous, [key]: file }));
                  clearResults();
                }} />)}
            </div>
            <div className="actions">
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? <><LoaderCircle className="spin" size={17} /> Generating…</> :
                  <>Generate all outputs<ArrowRight size={17} /></>}
              </button>
              {busy && <button type="button" className="cancel-button" onClick={cancel}>Cancel run</button>}
            </div>
          </form>
          <section className="card output-card" aria-label="Outputs">
            <div className="card-title"><div className="section-icon output-icon"><Files size={20} /></div><div><h2>Outputs</h2><p>Download each file when it’s ready.</p></div></div>
            {status && <div className={`status ${error ? 'status-error' : ''}`} role="status">
              {busy ? <LoaderCircle className="spin" size={17} /> : error ? <CircleAlert size={17} /> : artifacts.length ? <Check size={17} /> : null}
              {status}
            </div>}
            {error && <div className="error-message" role="alert">{error}</div>}
            {!artifacts.length && <ul className="planned-outputs">
              {plannedOutputs.map(([label, format]) => <li key={label}><FileSpreadsheet size={18} />
                <span>{label}</span><span className="output-format">{format}</span>
              </li>)}
            </ul>}
            {result && <button className="primary-button download-all" type="button"
              onClick={() => downloadFile(result.bundle)}><ArrowDownToLine size={17} /> Download all</button>}
            {artifacts.length > 0 && <ul className="downloads">
              {artifacts.map(file => <li key={file.name}>
                <FileSpreadsheet size={19} />
                <div><strong>{file.label}</strong><span>{file.name}</span></div>
                <button type="button" title={`Download ${file.label}`} aria-label={`Download ${file.label}`}
                  onClick={() => downloadFile(file)}><ArrowDownToLine size={18} /></button>
              </li>)}
            </ul>}
            <div className="privacy"><LockKeyhole size={15} /><span>Study files stay in this browser.</span></div>
          </section>
        </div>
        {logs.length > 0 && <details className="card logs" open={Boolean(error)}>
          <summary>Processing log <ChevronDown size={16} /></summary>
          <pre>{logs.join('\n')}</pre>
        </details>}
      </main>
      <footer className="site-footer">Created by Tejasvin R</footer>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
