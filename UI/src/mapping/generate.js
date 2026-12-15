import { zipSync } from 'fflate';
import { classifyFields, getOrCreate, normalize, resolveDates } from './dates.js';
import { readAls, readDel, readReference } from './inputs.js';
import { cdmsRows, mappingRows } from './rows.js';
import { cdmsWorkbook, mappingWorkbook, reportWorkbook } from './workbooks.js';

function delKey(variable) {
  const key = normalize(variable);
  return key.includes('tmp') || key.includes('form_oid') ? '' : key;
}

const safeFilename = value => value.replace(/[\\/*?:"<>|]/g, '_');
const pad = number => String(number).padStart(2, '0');

export async function generateMapping(files, { status = () => {}, log = () => {}, now = new Date() } = {}) {
  status('Reading the ALS, IRL reference, and DEL…');
  const als = await readAls(files.als);
  const reference = await readReference(files.irl, als.project);
  const catalog = await readDel(files.del);
  log(`Study ID: ${als.study}`);
  if (reference.hasApplicability) {
    const count = reference.forms.filter(form => form.applicable).length;
    log(`Applicability filter (${als.project}): kept ${count} of ${reference.forms.length} CRFs`);
  } else {
    log(`No '${als.project}' column found in the IRL reference. All reference forms are in scope.`);
  }

  const domains = new Map(), seen = new Set();
  const formsReport = [], datesReport = [], missingDel = [], cdms = [];
  const mapped = [];
  for (const { name: crfName, formId, domain, applicable } of reference.forms) {
    const oid = als.formIds.get(normalize(formId)) ?? als.forms.get(normalize(crfName));
    const name = crfName || formId;
    const identity = oid ? ['oid', normalize(oid)] : ['unmatched', normalize(name), normalize(formId)];
    const pair = JSON.stringify([domain, identity, applicable]);
    if (seen.has(pair)) continue;
    seen.add(pair);
    if (!applicable) {
      formsReport.push(['Not applicable', domain, name, formId, oid, null, null, null, null]);
      continue;
    }
    if (!oid) {
      formsReport.push(['Missing in ALS', domain, name, formId, null, null, null, null, null]);
      log(`Missing in ALS: ${name} → ${domain}`);
      continue;
    }
    const table = oid + '_BIOSTAT';
    const { direct, dates, times } = classifyFields(als.fields.get(oid) ?? []);
    formsReport.push(['Mapped', domain, name, formId, oid, table, direct.length, dates.length, times.length]);
    getOrCreate(domains, domain, () => []).push({ name, oid, table, direct, dates, times });
  }

  const month = new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(now).replace('Sept', 'Sep');
  const day = pad(now.getDate()), year = now.getFullYear();
  const fileDate = day + month + year;
  const hours = pad(now.getHours()), minutes = pad(now.getMinutes());
  const fileTime = hours + minutes;
  const prefix = safeFilename(als.study) + '_ConfStudyMap_';
  const workbookFiles = Object.create(null);
  status('Generating the CDMS, Mapping, and Report files…');
  for (const [domain, sources] of domains) {
    const del = catalog.get(normalize(domain)) ?? new Map();
    const datesByForm = resolveDates(sources.map(source => source.dates), del, domain);
    sources.forEach((source, index) => {
      source.dates = datesByForm[index];
      for (const { raw, converted, derivatives } of source.dates) {
        const missing = [converted, ...derivatives].filter(target => {
          const key = delKey(target);
          return key && !del.has(key);
        });
        datesReport.push([domain, source.oid, source.name, raw, converted, ...derivatives, missing.join(', ')]);
      }
      log(`${source.name} (${source.oid}) → ${domain}: ${source.direct.length} direct, ${source.dates.length} date, ${source.times.length} time`);
    });
    const mapping = mappingRows(sources, domain, als.study);
    const timeTargets = new Set(sources.flatMap(source => source.times.map(field => delKey(field.FieldOID ?? 'nan'))));
    const reportedTimes = new Set();
    for (const [table, source, , targetDomain, variable] of mapping.columnMaps) {
      const key = delKey(variable);
      if (!key || del.has(key) || reportedTimes.has(key)) continue;
      missingDel.push([table, source, targetDomain, variable]);
      if (timeTargets.has(key)) reportedTimes.add(key);
    }
    cdms.push(...cdmsRows(sources, domain));
    const filename = `${prefix}${safeFilename(domain)}_APPROVED_${fileDate}_${fileTime}.xlsx`;
    workbookFiles[filename] = await mappingWorkbook(mapping);
    mapped.push(domain);
  }
  log(`Domains mapped: ${mapped.length}. Rows missing from DEL: ${missingDel.length}.`);

  const { data: reportData, preview: report } = await reportWorkbook(missingDel, formsReport, datesReport, mapped);
  const artifacts = [
    { name: `${safeFilename(als.study)} Clinical Database Mapping Specification-V1.0 ${fileDate}.xlsx`,
      label: 'CDMS specification', data: await cdmsWorkbook(cdms) },
    { name: `${prefix}${fileDate}_${fileTime}.zip`, label: 'IRL Mapping ZIP',
      data: zipSync(workbookFiles, { level: 0 }) },
    { name: `${safeFilename(als.study)}_Report_${fileDate}_${fileTime}.xlsx`, label: 'Study & DEL report',
      data: reportData },
  ];
  const bundle = { name: `${safeFilename(als.study)}_IRL_Auto_Maps_${fileDate}_${hours}:${minutes}.zip`,
    data: zipSync(Object.fromEntries(artifacts.map(file => [file.name, file.data])), { level: 0 }) };
  return { artifacts, bundle, report };
}
