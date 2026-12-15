import ExcelJS from 'exceljs/dist/exceljs.min.js';
import { normalize, getOrCreate } from './dates.js';
import { ROW_HEADERS, COLUMN_HEADERS, CDMS_HEADERS } from './rows.js';

const standardDomains = [
  'DD_IRL', 'MH_IRL', 'DV_SSS_IRL', 'SU_F_IRL', 'PR_TRIGGER', 'SINT_TRIGGER',
  'SAE_TRIGGER', 'PR_PP_IRL', 'IE_IRL', 'MB_IRL', 'SAE_SUP2/HO_IRL',
];
export const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const line = { style: 'thin' };
const border = { top: line, bottom: line, left: line, right: line };

function addSheet(book, name, headers, rows, widths) {
  const sheet = book.addWorksheet(name);
  const header = sheet.addRow(headers);
  header.eachCell(cell => {
    cell.font = { bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'top' };
    cell.border = border;
  });
  for (const row of rows) sheet.addRow(row.map(value => value === '' ? null : value));
  if (widths) {
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: headers.length } };
    widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  }
  return sheet;
}

async function encode(book) {
  return new Uint8Array(await book.xlsx.writeBuffer());
}

export async function mappingWorkbook({ rowMaps, columnMaps }) {
  const book = new ExcelJS.Workbook();
  addSheet(book, 'Row Level Maps', ROW_HEADERS, rowMaps);
  addSheet(book, 'Column Level Maps', COLUMN_HEADERS, columnMaps);
  return encode(book);
}

export async function cdmsWorkbook(rows) {
  const book = new ExcelJS.Workbook();
  rows.sort((a, b) => compareText(a[3], b[3]) || compareText(a[1], b[1]) || compareText(a[4], b[4]));
  const sheet = addSheet(book, 'Database Mapping', CDMS_HEADERS, rows);
  const blackSide = { style: 'thin', color: { argb: 'FF000000' } };
  const blackBorder = { top: blackSide, bottom: blackSide, left: blackSide, right: blackSide };
  sheet.eachRow(row => {
    for (let index = 1; index <= CDMS_HEADERS.length; index++) {
      const cell = row.getCell(index);
      cell.border = blackBorder;
      if (row.number === 1) {
        cell.font = { bold: true, color: { argb: 'FF000000' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF808080' } };
      }
    }
  });
  for (const [column, width] of Object.entries({ A: 15, B: 20, C: 20, D: 20, E: 20, I: 40, K: 25 })) {
    sheet.getColumn(column).width = width;
  }
  return encode(book);
}

function addStandardDomainCheck(sheet, mappedDomains, formRows) {
  const mapped = new Map(mappedDomains.map(domain => [normalize(domain), domain]));
  const formStatuses = new Map();
  for (const [status, domain] of formRows) getOrCreate(formStatuses, normalize(domain), () => new Set()).add(status);
  ['Standard IRL Domain', 'Mapping Status', 'Mapped Target or Reason'].forEach((label, index) => {
    const cell = sheet.getCell(1, 6 + index);
    cell.value = label;
    cell.font = { bold: true };
  });
  [25, 23, 48].forEach((width, index) => { sheet.getColumn(6 + index).width = width; });
  for (const [index, domain] of standardDomains.entries()) {
    const names = [domain, ...domain.split('/')].map(normalize);
    const matched = names.map(name => mapped.get(name)).find(Boolean);
    const statuses = new Set(names.flatMap(name => [...(formStatuses.get(name) ?? [])]));
    const detail = matched || (statuses.has('Missing in ALS') ? 'Applicable reference form missing in ALS'
      : statuses.has('Not applicable') ? 'No applicable form for this study' : 'Target domain absent from IRL reference');
    [domain, matched ? 'Mapped' : 'Missing in Mapping', detail].forEach((value, column) => {
      const cell = sheet.getCell(index + 2, column + 6);
      cell.value = value;
      if (!matched) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
        cell.font = { bold: true, color: { argb: 'FF9C0006' } };
      }
    });
  }
}

function reportTable(sheet, firstColumn, columnCount, rowCount) {
  const values = row => Array.from({ length: columnCount }, (_, index) =>
    sheet.getCell(row, firstColumn + index).value ?? null);
  return {
    columns: values(1),
    rows: Array.from({ length: rowCount }, (_, index) => values(index + 2)),
  };
}

export async function reportWorkbook(missing, forms, dates, domains) {
  const book = new ExcelJS.Workbook();
  const report = addSheet(book, 'Report', ['Source Dataset', 'Source Variable', 'Target Dataset', 'Target Variable'],
    missing, [34, 31, 25, 31]);
  addStandardDomainCheck(report, domains, forms);
  const order = ['Missing in ALS', 'Mapped', 'Not applicable'];
  forms.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]) || compareText(a[1], b[1]) || compareText(a[2], b[2]));
  const formsSheet = addSheet(book, 'Forms', ['Status', 'Target Domain', 'IRL Reference Form', 'FormID', 'ALS Form OID', 'Source Dataset',
    'Direct fields', 'Date fields', 'Time fields'], forms, [19, 25, 57, 25, 25, 32, 15, 14, 14]);
  dates.sort((a, b) => compareText(a[0], b[0]) || compareText(a[1], b[1]));
  const datesSheet = addSheet(book, 'Date Variables', ['Target Domain', 'ALS Form OID', 'IRL Reference Form', 'Source Date (Raw)',
    'Converted Date (DAT/DTC)', 'DT Target', 'DY Target', 'EDY Target', 'Missing from DEL'],
  dates, [25, 25, 52, 30, 27, 23, 23, 23, 48]);
  return {
    data: await encode(book),
    preview: {
      'DEL Missing': reportTable(report, 1, 4, missing.length),
      'Standard Domains': reportTable(report, 6, 3, standardDomains.length),
      Forms: reportTable(formsSheet, 1, 9, forms.length),
      'Date Variables': reportTable(datesSheet, 1, 9, dates.length),
    },
  };
}
