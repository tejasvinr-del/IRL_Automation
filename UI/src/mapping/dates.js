export const text = value => String(value ?? '').trim();
export const normalize = value => text(value).replace(/\s+/g, ' ').toLowerCase();
export const isCheckbox = value => normalize(value) === 'checkbox';

export function getOrCreate(map, key, create) {
  if (!map.has(key)) map.set(key, create());
  return map.get(key);
}

export function classifyFields(fields) {
  const direct = [], dates = [], times = [];
  for (const field of fields) {
    const variable = normalize(field.VariableOID);
    if (!variable || ['nan', 'none'].includes(variable) || /LABEL|LBL/i.test(variable) || /LABEL|LBL/i.test(text(field.FieldOID))) continue;
    if (normalize(field.DataFormat) === 'hh:nn' && !isCheckbox(field.ControlType)) times.push(field);
    else if (normalize(field.ControlType) === 'datetime' && /DTC|DAT/i.test(text(field.FieldOID))) dates.push(field);
    else direct.push(field);
  }
  return { direct, dates, times };
}

const prefixes = ['_O_', 'O_', '_V_', 'V_'];
const exclusions = new Set(['ALCOHOL', 'CIGARETTES', 'CIGARS', 'PIPES', 'SMOKELESS', 'VAPE']
  .map(suffix => 'SUENDAT_' + suffix));
const derivativeSuffixes = ['DT', 'DY', 'EDY'];
const regexSpecial = new Set('.*+?^$()[]{}|\\');
const escapePattern = value => [...value].map(char => regexSpecial.has(char) ? '\\' + char : char).join('');

function dateField(field) {
  const oid = text(field.FieldOID);
  const pretext = normalize(field.PreText);
  const category = pretext.includes('start') ? 'START' : pretext.includes('end') ? 'END' : 'PLAIN';
  const endSuffix = category === 'START' ? 'STDY' : category === 'END' ? 'ENDY' : 'EDY';
  const upper = oid.toUpperCase();
  const conversionOnly = prefixes.some(prefix => upper.startsWith(prefix)) || exclusions.has(upper);
  const stem = /DTC/i.test(oid) ? oid.replace(/DTC.*$/i, '') : oid.replace(/DAT$/i, '');
  const defaults = conversionOnly ? [null, null, null] : ['DT', 'DY', endSuffix].map(suffix => stem + suffix);
  return { oid, category, endSuffix, stem, defaults, key: JSON.stringify([oid, category]) };
}

function dateRole(oid) {
  const upper = oid.toUpperCase();
  const stem = upper.split(/DAT|DTC/, 1)[0].replace(/_+$/, '');
  const marker = stem.match(/(START|END|ST|EN)(?:_?\d+)?$/) ?? upper.match(/(?:^|_)(START|END|ST|EN)(?:_|$)/);
  return marker ? marker[1].slice(0, 2).toLowerCase() : '';
}

function matchStem(oid, stems) {
  let best, length = -1;
  for (const stem of stems) {
    if (!new RegExp(escapePattern(stem) + '(?=(?:_?\\d+)?(?:dat|dtc)|_|$)').test(oid)) continue;
    if (stem.length > length) {
      best = stem;
      length = stem.length;
    } else if (stem.length === length) {
      best = undefined;
    }
  }
  return best;
}

function assignStartEnd(fields, resolved, del) {
  const suffixes = ['dt', 'dy', 'edy'];
  const stems = new Set();
  for (const name of del.keys()) {
    const match = name.match(/^(.*(?:st|en))(?:dt|dy|edy)$/);
    if (match) stems.add(match[1]);
  }
  const claims = new Map();
  for (const field of fields) {
    const oid = normalize(field.oid), stem = matchStem(oid, stems);
    if (stem === undefined) continue;
    const priority = (oid !== stem + 'dat' && oid !== stem + 'dtc' ? 2 : 0) + Number(oid.startsWith(stem));
    for (const [index, suffix] of suffixes.entries()) {
      const key = stem + suffix, current = normalize(resolved.get(field.key)[index]);
      if (del.has(key) && (current === key || !del.has(current))) {
        getOrCreate(claims, JSON.stringify([index, key]), () => []).push({ priority, field });
      }
    }
  }
  for (const [claim, candidates] of claims) {
    const [index, key] = JSON.parse(claim);
    const priority = Math.max(...candidates.map(candidate => candidate.priority));
    const winners = candidates.filter(candidate => candidate.priority === priority);
    if (winners.length !== 1) continue;
    const target = del.get(key);
    for (const [fieldKey, targets] of resolved) {
      const next = targets.map(existing => existing === target ? null : existing);
      if (fieldKey === winners[0].field.key) next[index] = target;
      resolved.set(fieldKey, next);
    }
  }
}

function assignNumbered(fields, resolved, del, domainStem) {
  if (fields.length < 2) return;
  const families = new Map();
  const indices = { dt: 0, dy: 1, edy: 2 };
  for (const [name, target] of del) {
    const match = name.match(/^(.+?)(edy|dt|dy)(\d*)$/);
    if (!match) continue;
    const [, stem, suffix, number] = match;
    const slots = getOrCreate(families, stem, () => new Map());
    getOrCreate(slots, number === '' ? null : Number(number), () => new Map()).set(indices[suffix], target);
  }
  const numbered = new Set([...families].filter(([, slots]) => [...slots.keys()].some(slot => slot !== null)).map(([stem]) => stem));
  const fieldsByStem = new Map();
  for (const field of fields) {
    const oid = normalize(field.oid);
    const matched = matchStem(oid, families.keys());
    const stem = matched ?? domainStem + dateRole(oid);
    if (numbered.has(stem)) getOrCreate(fieldsByStem, stem, () => []).push(field);
  }
  for (const [stem, members] of fieldsByStem) {
    const slots = new Map(families.get(stem));
    const base = slots.get(null);
    slots.delete(null);
    const familyTargets = new Set([...families.get(stem).values()].flatMap(targets => [...targets.values()]));
    const assigned = new Map();
    const remaining = [];
    for (const field of members) {
      const current = resolved.get(field.key).filter(name => name && del.has(normalize(name)));
      if (current.length && !current.some(name => familyTargets.has(name))) continue;
      const marker = normalize(field.oid).match(/([0-9]+)(?=dat|dtc)|(?:dat|dtc)_?(\d+)(?=_|$)|_(\d+)$/);
      const number = marker ? Number(marker.slice(1).find(Boolean)) : null;
      if (slots.has(number)) {
        assigned.set(field.key, slots.get(number));
        slots.delete(number);
      } else {
        remaining.push(field);
      }
    }
    if (base?.size && remaining.length) {
      const baseValues = new Set(base.values());
      const primary = remaining.findIndex(field => resolved.get(field.key).some(name => baseValues.has(name)));
      const [field] = remaining.splice(Math.max(0, primary), 1);
      assigned.set(field.key, base);
    }
    const numbers = [...slots.keys()].sort((a, b) => a - b);
    for (const [index, field] of remaining.slice(0, numbers.length).entries()) {
      assigned.set(field.key, slots.get(numbers[index]));
    }
    const allocated = new Set([...assigned.values()].flatMap(targets => [...targets.values()]));
    for (const field of fields) {
      const targets = assigned.get(field.key);
      resolved.set(field.key, resolved.get(field.key).map((name, index) => {
        if (!targets) return allocated.has(name) ? null : name;
        const defaultName = field.defaults[index];
        let fallback = name || defaultName;
        if (familyTargets.has(fallback)) fallback = familyTargets.has(defaultName) ? null : defaultName;
        return targets.get(index) ?? fallback;
      }));
    }
  }
}

function resolveDomain(fields, del, domainStem) {
  const candidates = new Map(), byRole = new Map(), exact = new Set(), owners = new Map();
  for (const field of fields) {
    const role = dateRole(field.oid);
    getOrCreate(byRole, role, () => []).push(field);
    const stems = [field.stem];
    let shortStem = field.oid.replace(/DAT(?:_.*|\d+)$/i, '');
    if (shortStem && shortStem !== field.oid) {
      if (role && !shortStem.toLowerCase().endsWith(role)) shortStem += role.toUpperCase();
      stems.push(shortStem);
    }
    candidates.set(field.key, field.defaults.map((target, index) => {
      let key = normalize(target);
      if (index === 2 && role && del.has(normalize(field.stem + 'EDY'))) key = normalize(field.stem + 'EDY');
      exact.add(key);
      const suffixes = index === 2 ? ['EDY', field.endSuffix] : [derivativeSuffixes[index]];
      const aliases = [...new Set(stems.flatMap(stem => suffixes.map(suffix => normalize(stem + suffix))))];
      for (const alias of aliases) {
        getOrCreate(owners, alias, () => new Set()).add(JSON.stringify([normalize(field.oid), key]));
      }
      return { target, key, aliases };
    }));
  }
  const resolved = new Map();
  for (const [field, values] of candidates) {
    resolved.set(field, values.map(({ target, key, aliases }) => {
      const alias = aliases.find(name => del.has(name) && !exact.has(name) && owners.get(name).size === 1);
      return del.get(key) ?? del.get(alias) ?? target;
    }));
  }
  assignStartEnd(fields, resolved, del);
  assignNumbered(fields, resolved, del, domainStem);

  const claimed = new Set([...resolved.values()].flat().filter(Boolean).map(normalize));
  const groups = new Map();
  for (const name of del.keys()) {
    if (!name.endsWith('dt')) continue;
    const stem = name.slice(0, -2);
    const keys = [name, stem + 'dy', stem + 'edy'];
    if (!keys.every(key => del.has(key) && !claimed.has(key))) continue;
    const role = /(?:st|en)$/.test(stem) ? stem.slice(-2) : '';
    getOrCreate(groups, role, () => new Map()).set(stem, keys.map(key => del.get(key)));
  }
  for (const [role, members] of byRole) {
    const unmatched = members.filter(field => resolved.get(field.key).every(target => target && !del.has(normalize(target))));
    if (unmatched.length !== 1) continue;
    const matches = groups.get(role);
    const targets = matches?.get(domainStem + role) ?? (matches?.size === 1 ? matches.values().next().value : null);
    if (targets) resolved.set(unmatched[0].key, targets);
  }
  return resolved;
}

function fillRepeatedFamilies(fields, resolved, del) {
  const families = new Map();
  for (const field of fields) {
    const match = field.oid.match(/^(.+?)(?:_?\d+)?(?:DAT|DTC)(?=_|\d|$)/i);
    if (resolved.has(field.key) && match) {
      getOrCreate(families, normalize(match[1]), () => []).push({ stem: match[1], field });
    }
  }
  for (const [family, members] of families) {
    if (members.length < 2) continue;
    const pattern = new RegExp('^' + escapePattern(family) + '(?:edy|stdy|endy|dt|dy)(\\d*)$');
    const slots = new Map();
    for (const key of del.keys()) {
      const match = key.match(pattern);
      if (match) slots.set(key, Number(match[1]));
    }
    const assigned = new Map(), used = new Set();
    for (const { field } of members) {
      const slot = resolved.get(field.key).map(normalize).map(key => slots.get(key))
        .find(number => number !== undefined && !used.has(number));
      if (slot !== undefined) {
        used.add(slot);
        assigned.set(field.key, slot);
      }
    }
    const remaining = members.map(member => member.field).filter(field => !assigned.has(field.key));
    if (remaining.length && !used.has(0)) {
      const index = remaining.findIndex(field => [family + 'dat', family + 'dtc'].includes(normalize(field.oid)));
      const [primary] = remaining.splice(Math.max(0, index), 1);
      assigned.set(primary.key, 0);
    }
    let next = 1;
    for (const field of remaining) {
      while (used.has(next)) next++;
      assigned.set(field.key, next++);
    }
    for (const [key, slot] of assigned) {
      const targets = resolved.get(key).map((current, index) => {
        const name = normalize(current);
        if (del.has(name) && (slots.get(name) ?? slot) === slot) return del.get(name);
        const fallback = members[0].stem + derivativeSuffixes[index] + (slot || '');
        return del.get(normalize(fallback)) ?? fallback;
      });
      resolved.set(key, targets);
    }
  }
}

export function resolveDates(dateFrames, del, domain) {
  const forms = dateFrames.map(frame => frame.map(dateField));
  const fields = [...new Map(forms.flat().filter(field => field.defaults[0]).map(field => [field.key, field])).values()];
  const domainTargets = resolveDomain(fields, del, normalize(domain).split('_', 1)[0]);
  return forms.map(form => {
    const unique = [...new Map(form.map(field => [field.key, field])).values()];
    const resolved = new Map(unique.filter(field => domainTargets.has(field.key))
      .map(field => [field.key, domainTargets.get(field.key)]));
    fillRepeatedFamilies(unique, resolved, del);
    return form.map(({ oid, category, key, defaults }) => ({
      raw: oid + '_RAW', converted: oid, category, derivatives: resolved.get(key) ?? defaults,
    }));
  });
}
