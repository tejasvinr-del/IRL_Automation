import mandatory from './mandatory_variables.json' with { type: 'json' };
import { isCheckbox, normalize, text } from './dates.js';

export const ROW_HEADERS = ['Source Dataset', 'Source Layer', 'Sequence', 'Function',
  'Business Logic', 'Technical Logic', 'Target Dataset'];
export const COLUMN_HEADERS = ['Source Dataset', 'Source Variable', 'Source Layer', 'Target Dataset',
  'Target Variable', 'Sequence', 'Function Name', 'Function Type', 'Business Logic', 'Technical Logic'];
export const CDMS_HEADERS = ['Source System', 'Source Table', 'Source Column', 'Target Table', 'Target Column',
  'DataType', 'Length', 'Precision', 'Mapping Logic (pseudo code)', 'Transpose', 'Additional details'];

const subjectTargets = ['subjid', 'usubjid'];
const subject = subjectTargets.flatMap(target => mandatory.filter(entry => normalize(entry.target_variable) === target));
const remaining = mandatory.filter(entry => !subjectTargets.includes(normalize(entry.target_variable)));

function technicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(technicalJson).join(', ') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).map(([key, item]) => technicalJson(key) + ': ' + technicalJson(item)).join(', ') + '}';
  }
  return JSON.stringify(value).replace(/[^\x00-\x7f]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

function substitute(value, domain, study) {
  if (typeof value === 'string') return value.replaceAll('{{TARGET_DATASET}}', () => domain).replaceAll('{{STUDY_ID}}', () => study);
  if (Array.isArray(value)) return value.map(item => substitute(item, domain, study));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, domain, study)]));
  }
  return value;
}

function checkboxLogic(oid) {
  return {
    groups: [
      { outvar_value: ['Yes'], inval_condition: `${oid} = 1 `, inval_ifelse: 'if', invar: [oid] },
      { outvar_value: ['No'], inval_condition: `${oid} = 0 `, inval_ifelse: 'else if', invar: [oid] },
      { outvar_value: [''], inval_ifelse: 'else' },
    ],
  };
}

export function mappingRows(sources, domain, study) {
  const rowMaps = sources.map(({ table }, index) => [table, 'PDL', index, index ? 'APPEND' : 'COPY', '', '', domain]);
  const columnMaps = [];
  const add = (table, source, target, name, logic, business = '', type = 'OTB') => {
    columnMaps.push([table, source, 'PDL', domain, target, columnMaps.length, name, type, business,
      logic == null ? '' : technicalJson(logic)]);
  };
  const standard = entries => {
    for (const entry of entries) {
      add(sources[0].table, entry.source_variable ?? '', entry.target_variable ?? '', entry.function_name ?? '',
        substitute(entry.technical_logic, domain, study), entry.business_logic ?? '', entry.function_type ?? 'OTB');
    }
  };
  standard(subject);
  for (const { table, direct, dates, times } of sources) {
    for (const field of direct) {
      const oid = text(field.FieldOID ?? 'nan');
      const checkbox = isCheckbox(field.ControlType);
      add(table, oid, oid, checkbox ? 'IFTHEN' : 'COPY', checkbox ? checkboxLogic(oid) : null);
    }
    for (const { raw, converted, category, derivatives: [dt, dy, edy] } of dates) {
      add(table, raw, converted, 'CUSTOM_FUNCTION',
        { function: 'M_DATE_CONVERT', invar_date: raw, inval_date_format: 'date11.' }, `PreText: ${category}`);
      if (dt != null) add(table, converted, dt, 'CUSTOM_FUNCTION',
        { function: 'M_DATE', invar: converted, outvar_date: dt });
      if (dy != null) add(table, converted, dy, 'CUSTOM_FUNCTION',
        { function: 'M_DATE_DY', inds_ref: 'CONF.DM', invar_ref_date: 'RFSTDTC', invar_merge_keys: 'USUBJID', invar_date: converted });
      if (edy != null) add(table, converted, edy, 'CUSTOM_FUNCTION',
        { function: 'M_DATE_EDY', inds_ref: 'CONF.DM', invar_ref_date: 'RFENDTC', invar_merge_keys: 'USUBJID', invar_date: converted });
    }
    for (const field of times) {
      const oid = text(field.FieldOID ?? 'nan');
      add(table, oid, oid, 'COMPRESS', { inval_mod_key: 'P' });
      add(table, oid, oid, 'CUSTOM_FUNCTION', { function: 'M_REPLACE_NA', invars: [oid] });
    }
  }
  standard(remaining);
  return { rowMaps, columnMaps };
}

export function cdmsRows(sources, domain) {
  const rows = [];
  function add(table, source, target, logic, type = 'VARCHAR2', length = 200) {
    rows.push(['RAVE', table, source, domain, target, type, length, null, logic, 'All', null]);
  }
  for (const { table, direct, dates, times } of sources) {
    for (const field of direct) {
      const oid = text(field.FieldOID ?? 'nan');
      add(table, oid, oid, isCheckbox(field.ControlType)
        ? `If ${oid} = 1 then ‘Yes’; If ${oid} = 0 then ‘No’; Else null` : 'Direct Move');
    }
    for (const { raw, converted, derivatives: [dt, dy, edy] } of dates) {
      add(table, raw, converted, 'DATE in ISO8601 Format', 'VARCHAR2', 8);
      if (dt != null) add('DERIVED', converted, dt, 'Populate in date9 format', 'NUMBER', 8);
      const value = dt || `INPUT(${converted}, YYMMDD10.)`;
      if (dy != null) add('DERIVED', null, dy, `${dy} = (${value} – RFSTDT) + (1 if ${value} >= RFSTDT)`, 'NUMBER', 8);
      if (edy != null) add('DERIVED', null, edy, `${edy} = (${value} – RFENDT) + 1`, 'NUMBER', 8);
    }
    for (const field of times) {
      const oid = text(field.FieldOID ?? 'nan');
      add(table, oid, oid, 'Direct Move');
    }
  }

  const { table } = sources[0];
  add('DERIVED', null, 'CVISIT', 'IF VISITNUM = "" then CVISIT=VISIT;');
  add('DERIVED', null, 'USUBJID', 'Map USUBJID from DM using the SUBJID variable. and USUBJID = coalesce(USUBJID,SUBJID)', 'VARCHAR2', 20);
  add(table, 'RECORDDATE', 'DCMDATE', 'DATE in ISO8601 Format', 'VARCHAR2', 8);
  add(table, null, 'DOMAIN', `"${domain}"`, 'VARCHAR2', 10);
  add(table, 'DATAPAGENAME', 'GRPID', 'Direct Move');
  add(table, 'SITENUMBER', 'INVID', "IF(INSTR(SITENUMBER,'#')!=0,SUBSTR(SITENUMBER,1,instr(SITENUMBER,'#')-1),SITENUMBER)", 'VARCHAR2', 10);
  add(table, 'RECORDID', 'SPID', "RV-'||to_char(to_decimal(RECORDID))||'-L'||to_char(to_decimal(RECORDPOSITION))||'-T'||<seq>", 'VARCHAR2', 45);
  add(table, 'PROJECT', 'STUDYID', 'Direct Move', 'VARCHAR2', 30);
  add(table, 'SUBJECT', 'SUBJID', 'Direct Move', 'NUMBER', 10);
  add(table, 'INSTANCENAME', 'VISIT', "Replace(INSTANCENAME,'(1)','')", 'VARCHAR2', 60);
  add(table, 'FOLDERNAME', 'VISITNUM', "IF UPPER(FOLDERNAME) LIKE '%UNSCHED%' THEN 9999 ELSE LOOKUP{VISIT= FOLDERNAME; VISITNUM}.", 'NUMBER', 8);
  return rows;
}
