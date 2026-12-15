import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { read, utils } from 'xlsx';
import { getOrCreate, normalize, text } from './dates.js';

const IRL_SHEET = 'CRFs 1 to 1 mapping';
const ALS_SHEETS = {
  Forms: ['OID', 'DraftFormName'],
  Fields: ['FormOID', 'FieldOID', 'VariableOID', 'DataFormat', 'ControlType'],
  CRFDraft: ['ProjectName'],
};
const MISSING = new Set(['', '#N/A', '#N/A N/A', '#NA', '-1.#IND', '-1.#QNAN', '-NaN', '-nan',
  '1.#IND', '1.#QNAN', '<NA>', 'N/A', 'NA', 'NULL', 'NaN', 'None', 'n/a', 'nan', 'null']);
const extension = name => name.toLowerCase().match(/\.[^.]+$/)?.[0];
const clean = value => MISSING.has(value) ? null : value;

async function withInput(description, readInput) {
  try {
    return await readInput();
  } catch (error) {
    throw new Error(`${description}. ${error.message}`, { cause: error });
  }
}

function unpackAls(name, bytes) {
  if (extension(name) !== '.zip') return { name, bytes };
  const accepted = new Set(['.xls', '.xlsx', '.xlsm', '.xml']);
  const candidates = [];
  unzipSync(bytes, { filter: file => {
    const parts = file.name.replaceAll('\\', '/').split('/');
    if (parts.every(part => !part.startsWith('.') && part !== '__MACOSX') && accepted.has(extension(parts.at(-1)))) {
      candidates.push(file.name);
    }
    return false;
  } });
  if (candidates.length !== 1) {
    throw new Error(`The ZIP must contain one ALS export (.xls, .xlsx, .xlsm, or .xml). Found ${candidates.length} supported files.`);
  }
  const [entry] = candidates;
  const contents = unzipSync(bytes, { filter: file => file.name === entry });
  return { name: entry.replaceAll('\\', '/').split('/').at(-1), bytes: contents[entry] };
}

function readRaveSheets(bytes, decoder) {
  const parser = new SaxesParser({ xmlns: true });
  const sheets = new Map();
  let rows, row, cellIndex, content;
  parser.on('opentag', tag => {
    if (tag.local === 'Worksheet') {
      const name = Object.values(tag.attributes).find(attribute => attribute.local === 'Name')?.value;
      rows = Object.hasOwn(ALS_SHEETS, name) ? [] : null;
      if (rows) sheets.set(name, rows);
    }
    if (!rows) return;
    if (tag.local === 'Row') {
      row = [];
      cellIndex = 0;
    }
    if (row && tag.local === 'Cell') {
      const index = Object.values(tag.attributes).find(attribute => attribute.local === 'Index')?.value;
      if (index) cellIndex = Number(index) - 1;
      row[cellIndex] = null;
    }
    if (row && tag.local === 'Data') content = '';
  });
  const append = value => { if (content !== undefined) content += value; };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', tag => {
    if (!rows) return;
    if (tag.local === 'Data' && row) {
      row[cellIndex] = content.trim() || null;
      content = undefined;
    }
    if (tag.local === 'Cell') cellIndex++;
    if (tag.local === 'Row') {
      rows.push(row);
      row = null;
    }
    if (tag.local === 'Worksheet') rows = null;
  });
  const chunkSize = 256 * 1024;
  for (let start = 0; start < bytes.length; start += chunkSize) {
    parser.write(decoder.decode(bytes.subarray(start, start + chunkSize), { stream: true }));
  }
  parser.write(decoder.decode()).close();
  return sheets;
}

function readSheet(workbook, name) {
  const sheet = workbook.Sheets[name];
  if (!sheet) throw new Error(`Worksheet '${name}' was not found.`);
  return utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true })
    .map(row => row.map(clean));
}

function objectsIn(sheets, name, required, filename) {
  const [header = [], ...body] = sheets.get(name) ?? [];
  const missing = required.filter(column => !header.includes(column));
  if (missing.length) {
    throw new Error(`Worksheet '${name}' in '${filename}' is missing required columns: ${missing.join(', ')}.`);
  }
  return body.map(row => Object.fromEntries(header.map((column, index) => [column, row[index]])));
}

export async function readAls(file) {
  return withInput(`Could not read ALS '${file.name}'`, async () => {
    const { name, bytes } = unpackAls(file.name, new Uint8Array(await file.arrayBuffer()));
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
      bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    const prefix = new TextDecoder(encoding).decode(bytes.subarray(0, 512)).trimStart();
    let sheets;
    if (prefix.startsWith('<')) {
      sheets = readRaveSheets(bytes, new TextDecoder(encoding, { fatal: true }));
    } else {
      const workbook = read(bytes);
      sheets = new Map(Object.keys(ALS_SHEETS).filter(sheet => workbook.Sheets[sheet])
        .map(sheet => [sheet, readSheet(workbook, sheet)]));
    }
    const forms = new Map(), formIds = new Map(), fields = new Map();
    for (const form of objectsIn(sheets, 'Forms', ALS_SHEETS.Forms, name)) {
      const key = normalize(form.DraftFormName);
      const oid = text(form.OID);
      if (!oid) continue;
      if (key && !forms.has(key)) forms.set(key, oid);
      if (!formIds.has(normalize(oid))) formIds.set(normalize(oid), oid);
    }
    for (const field of objectsIn(sheets, 'Fields', ALS_SHEETS.Fields, name)) {
      getOrCreate(fields, text(field.FormOID), () => []).push(field);
    }
    const draft = objectsIn(sheets, 'CRFDraft', ALS_SHEETS.CRFDraft, name);
    const project = text(draft.find(row => row.ProjectName != null)?.ProjectName);
    return { forms, formIds, fields, project, study: project || name.split('_', 1)[0] };
  });
}

async function readTabular(file, sheet) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const csv = extension(file.name) === '.csv';
  const workbook = csv
    ? read(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { type: 'string', FS: ',', raw: true })
    : read(bytes);
  return readSheet(workbook, csv ? workbook.SheetNames[0] : (sheet ?? workbook.SheetNames[0]));
}

export async function readReference(file, project) {
  return withInput(`Could not read IRL reference '${file.name}'`, async () => {
    const [headers = [], ...rows] = await readTabular(file, IRL_SHEET);
    const headings = headers.map(name => normalize(name).replace(/[\s_-]/g, ''));
    const formId = headings.indexOf('formid');
    let crf = headings.findIndex(name => ['crfname', 'crfnames'].includes(name));
    if (crf < 0 && formId < 0) crf = 0;
    let domain = headings.findIndex(name => ['irldomain', 'targetdomain'].includes(name));
    if (domain < 0) domain = headings.findIndex((_, index) => index !== crf && index !== formId);
    if (domain < 0 || domain === crf) throw new Error('Expected an IRL domain and a FormID or CRF names column.');

    const study = headers.findIndex(name => normalize(name) === normalize(project || 'None'));
    const forms = rows.map(row => ({
      name: text(row[crf]), formId: text(row[formId]), domain: text(row[domain]),
      applicable: study < 0 || normalize(row[study]) === 'applicable',
    })).filter(row => row.domain && (row.formId || row.name));
    return { forms, hasApplicability: study >= 0 };
  });
}

export async function readDel(file) {
  return withInput(`Could not read DEL '${file.name}'`, async () => {
    const [header = [], ...rows] = await readTabular(file);
    const keys = header.map(name => text(name).replace(/\*+$/, '').trim().toLowerCase());
    const domainColumn = keys.lastIndexOf('domain'), variableColumn = keys.lastIndexOf('variable name');
    if (domainColumn < 0 || variableColumn < 0) {
      throw new Error("Expected columns 'Domain' and 'Variable Name' (optionally with a trailing '*').");
    }
    const catalog = new Map();
    for (const row of rows) {
      const domain = normalize(row[domainColumn]), variable = text(row[variableColumn]);
      if (!domain || !variable) continue;
      const targets = getOrCreate(catalog, domain, () => new Map());
      if (!targets.has(normalize(variable))) targets.set(normalize(variable), variable);
    }
    return catalog;
  });
}
