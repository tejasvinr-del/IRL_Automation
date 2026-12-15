import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Archive, ArrowDownToLine, ArrowRight, Check, ChevronDown, CircleAlert, Database,
  FileSpreadsheet, FileUp, Files, ListChecks, LoaderCircle, LockKeyhole, Workflow, X,
} from 'lucide-react';
import './styles.css';

const inputs = {
  als: { title: 'ALS export', help: 'Rave workbook, XML, or a ZIP containing one ALS export', accept: '.xls,.xlsx,.xlsm,.xml,.zip', icon: Database },
  irl: { title: 'IRL mapping reference', help: 'Form IDs or CRF names and their target domains', accept: '.csv,.xls,.xlsx,.xlsm', icon: Workflow },
  del: { title: 'DEL reference', help: 'Target variable dictionary for the study report', accept: '.csv,.xls,.xlsx,.xlsm', icon: ListChecks },
};
const plannedOutputs = [
  ['CDMS specification', 'Excel', FileSpreadsheet],
  ['IRL Mapping', 'ZIP', Archive],
  ['Study & DEL report', 'Excel', ListChecks],
];

function FilePicker({ id, spec, file, disabled, onChange }) {
  const [dragging, setDragging] = useState(false);
  const Icon = spec.icon;
  return (
    <div className="picker">
      <span className={`input-icon input-icon--${id}`} aria-hidden="true"><Icon size={19} /></span>
      <div className="picker-content">
        <label htmlFor={id}>{spec.title}</label>
        <p id={`${id}-help`} className="field-help">{spec.help}</p>
      </div>
      <div className={`file-zone ${file ? 'has-file' : ''} ${dragging ? 'dragging' : ''}`}
        onDragOver={event => {
          event.preventDefault();
          event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          if (!disabled && event.dataTransfer.files[0]) onChange(event.dataTransfer.files[0]);
        }}>
        <input id={id} type="file" accept={spec.accept} disabled={disabled}
          aria-describedby={`${id}-help ${id}-formats`}
          onChange={event => {
            const [chosen] = event.target.files;
            if (chosen) onChange(chosen);
            event.target.value = '';
          }} />
        <span className="file-icon" aria-hidden="true">{file ? <Check size={17} /> : <FileUp size={17} />}</span>
        <div className="file-caption">
          <div className="file-name" title={file?.name}>{file?.name ?? 'Choose file'}</div>
          <span id={`${id}-formats`}>{file ? 'Click to replace' : spec.accept.split(',').join(' · ')}</span>
        </div>
        {file && <button className="remove-file" type="button" disabled={disabled}
          aria-label={`Clear ${spec.title}`} onClick={() => onChange(null)}><X size={16} /></button>}
      </div>
    </div>
  );
}

function WorkflowPreview({ selected, ready }) {
  return (
    <div className="flow-preview" aria-hidden="true">
      <div className="flow-files">
        {['ALS', 'IRL', 'DEL'].map((label, index) => (
          <span className={selected[index] ? 'flow-selected' : ''} key={label}>
            {selected[index] ? <Check size={14} /> : <FileSpreadsheet size={14} />}{label}
          </span>
        ))}
      </div>
      <span className="flow-line" />
      <div className="flow-engine"><Workflow size={29} strokeWidth={1.7} /></div>
      <span className="flow-line" />
      <div className="flow-files flow-results">
        {['CDMS', 'Mapping', 'Report'].map(label => (
          <span className={ready ? 'flow-selected' : ''} key={label}>
            {ready ? <Check size={14} /> : <Files size={14} />}{label}
          </span>
        ))}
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
  const outputs = useRef(null);
  const artifacts = result?.artifacts ?? [];
  const selectedFiles = Object.keys(inputs).map(key => Boolean(files[key]));
  const selectedCount = selectedFiles.filter(Boolean).length;

  useEffect(() => () => activeWorker.current?.terminate(), []);
  useEffect(() => {
    if (result && window.matchMedia('(max-width: 930px)').matches) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      outputs.current?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
    }
  }, [result]);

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
          <div className="creator">
            <span className="creator-mark" aria-hidden="true">TR</span>
            <div><span>Created by</span><strong>Tejasvin R</strong></div>
          </div>
        </div>
      </header>
      <main className="workspace">
        <div className="page-heading">
          <div className="hero-copy">
            <h1>Generate <span>study mapping</span></h1>
            <p>Bring your ALS, IRL, and DEL files together to create the CDMS, Mapping ZIP, and study report in one run.</p>
            <div className="local-label"><LockKeyhole size={14} /> Study files stay on your device</div>
          </div>
          <WorkflowPreview selected={selectedFiles} ready={Boolean(result)} />
        </div>
        <div className="work-grid">
          <form className="card input-card" onSubmit={submit}>
            <div className="card-title">
              <span className="section-icon"><FileUp size={20} /></span>
              <div><h2>Study inputs</h2><p>Choose a file or drop it onto its upload area.</p></div>
              <span className={`input-count ${selectedCount === 3 ? 'complete' : ''}`} aria-live="polite">
                {selectedCount === 3 && <Check size={13} />}{selectedCount} of 3 selected
              </span>
            </div>
            <div className="fields-grid">
              {Object.entries(inputs).map(([key, spec]) => <FilePicker key={key} id={key} spec={spec}
                file={files[key]} disabled={busy} onChange={file => {
                  setFiles(previous => ({ ...previous, [key]: file }));
                  clearResults();
                }} />)}
            </div>
            {error && !status && <div className="error-message input-error" role="alert">{error}</div>}
            <div className="actions">
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? <><LoaderCircle className="spin" size={17} /> Generating…</> :
                  <>Generate all outputs<ArrowRight size={17} /></>}
              </button>
              {busy && <button type="button" className="cancel-button" onClick={cancel}>Cancel run</button>}
            </div>
          </form>
          <section className="card output-card" aria-label="Outputs" ref={outputs}>
            <div className="card-title">
              <span className="section-icon output-icon"><Files size={20} /></span>
              <div><h2>Outputs</h2><p>{result ? 'Download a file or get the full bundle.' : 'Available after you generate the mapping.'}</p></div>
            </div>
            {status && <div className={`status ${error ? 'status-error' : ''}`} role="status">
              {busy ? <LoaderCircle className="spin" size={17} /> : error ? <CircleAlert size={17} /> : artifacts.length ? <Check size={17} /> : null}
              {status}
            </div>}
            {error && status && <div className="error-message" role="alert">{error}</div>}
            {!artifacts.length && <ul className="planned-outputs">
              {plannedOutputs.map(([label, format, Icon]) => <li key={label}><span className="output-file-icon"><Icon size={19} /></span>
                <span>{label}</span><span className="output-format">{format}</span>
              </li>)}
            </ul>}
            {result && <button className="primary-button download-all" type="button"
              onClick={() => downloadFile(result.bundle)}><ArrowDownToLine size={17} /> Download all</button>}
            {artifacts.length > 0 && <ul className="downloads">
              {artifacts.map(file => <li key={file.name}>
                <span className="output-file-icon">{file.name.endsWith('.zip') ? <Archive size={19} /> : <FileSpreadsheet size={19} />}</span>
                <div><strong>{file.label}</strong><span>{file.name}</span></div>
                <button type="button" title={`Download ${file.label}`} aria-label={`Download ${file.label}`}
                  onClick={() => downloadFile(file)}><ArrowDownToLine size={18} /></button>
              </li>)}
            </ul>}
          </section>
        </div>
        {logs.length > 0 && <details className="card logs" open={Boolean(error)}>
          <summary>Processing log <ChevronDown size={16} /></summary>
          <pre>{logs.join('\n')}</pre>
        </details>}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
