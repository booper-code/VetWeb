// Deterministic Option B summary builder and formatted metrics serializer.
//
// Pure TypeScript — runs offline and guarantees zero diagnostic or prescriptive
// language.

import { lookupAnalyteInfo } from '@/lib/lab-dictionary';
import { normalizeAnalyteCode, type VerifiedFlag, type VerifiedLabExtraction, type VerifiedLabRow } from '@/lib/lab-verifier';

export const LAB_SUMMARY_FOOTER =
  'AI-extracted readout from the uploaded printout — not a diagnosis or treatment recommendation. Confirm highlighted values against the photo before saving.';

const DIFFERENTIAL_STEMS: Record<string, string> = {
  NEU: 'neutrophil',
  LYM: 'lymphocyte',
  MONO: 'monocyte',
  EOS: 'eosinophil',
  BASO: 'basophil',
  MID: 'mid-sized white blood cell',
  RETIC: 'reticulocyte',
};

const SPECIAL_PROSE_NAMES: Record<string, string> = {
  WBC: 'total white blood cell count',
  RBC: 'red blood cell count',
  PLT: 'platelet count',
};

const flagWord = (flag: VerifiedFlag): string => {
  if (flag === 'H') return 'High';
  if (flag === 'L') return 'Low';
  if (flag === 'N') return 'Normal';
  return '';
};

const formatRange = (row: Pick<VerifiedLabRow, 'refLow' | 'refHigh' | 'refRaw'>): string => {
  const raw = row.refRaw?.trim() ?? '';
  if (row.refLow !== null && row.refHigh !== null) {
    const rawMatch = /^([0-9]+(?:\.[0-9]+)?)\s*[–-]\s*([0-9]+(?:\.[0-9]+)?)$/.exec(raw);
    if (rawMatch && Number(rawMatch[1]) === row.refLow && Number(rawMatch[2]) === row.refHigh) {
      return `${rawMatch[1]}–${rawMatch[2]}`;
    }
    return `${row.refLow}–${row.refHigh}`;
  }
  return raw;
};

const formatValueWithUnit = (value: string, unit: string): string => {
  const v = value.trim();
  const u = unit.trim();
  if (!u) return v;
  if (u === '%') return `${v}%`;
  return `${v} ${u}`;
};

const toProseLabel = (label: string): string =>
  label
    .split(/\s+/)
    .map(token => {
      if (/[A-Z].*[A-Z0-9]|^[a-z][A-Z]/.test(token)) return token;
      if (token.includes('/')) {
        return token
          .split('/')
          .map(part => (/[A-Z].*[A-Z0-9]|^[a-z][A-Z]/.test(part) ? part : part.toLowerCase()))
          .join('/');
      }
      return token.toLowerCase();
    })
    .join(' ');

type SummaryRowItem = {
  canonicalCode: string;
  displayKey: string;
  valueUnit: string;
  range: string;
  effectiveFlag: VerifiedFlag;
};

type ProseClause = {
  subject: string;
  plural: boolean;
  dir: 'above' | 'below';
  detail: string;
};

const capitalizeFirst = (text: string): string =>
  text ? text.charAt(0).toUpperCase() + text.slice(1) : text;

const isPercentDisplayKey = (displayKey: string): boolean => /%(?:\s+#\d+)?$/.test(displayKey);
const isAbsoluteDisplayKey = (displayKey: string): boolean => /#(?:\s+#\d+)?$/.test(displayKey);

function singleRowProseSubject(row: SummaryRowItem): string {
  const stem = DIFFERENTIAL_STEMS[row.canonicalCode];
  if (stem) {
    if (isPercentDisplayKey(row.displayKey)) return `the ${stem} percentage`;
    if (isAbsoluteDisplayKey(row.displayKey)) return `the ${stem} absolute count`;
  }
  const special = SPECIAL_PROSE_NAMES[row.canonicalCode];
  if (special) return `the ${special}`;
  const info = lookupAnalyteInfo(row.canonicalCode);
  if (info) return `the ${toProseLabel(info.label)}`;
  return row.displayKey;
}

function buildProseClauses(flagged: readonly SummaryRowItem[]): ProseClause[] {
  const consumed = new Set<number>();
  const clauses: ProseClause[] = [];

  for (let i = 0; i < flagged.length; i++) {
    if (consumed.has(i)) continue;
    const row = flagged[i];
    const dir: 'above' | 'below' = row.effectiveFlag === 'H' ? 'above' : 'below';
    const stem = DIFFERENTIAL_STEMS[row.canonicalCode];

    // Collapse % and # differential rows of the same analyte & direction into one readable clause.
    if (stem && (isPercentDisplayKey(row.displayKey) || isAbsoluteDisplayKey(row.displayKey))) {
      const wantPercent = !isPercentDisplayKey(row.displayKey);
      const partnerIndex = flagged.findIndex((candidate, idx) =>
        idx > i
        && !consumed.has(idx)
        && candidate.canonicalCode === row.canonicalCode
        && candidate.effectiveFlag === row.effectiveFlag
        && (wantPercent ? isPercentDisplayKey(candidate.displayKey) : isAbsoluteDisplayKey(candidate.displayKey)),
      );
      if (partnerIndex !== -1) {
        consumed.add(i);
        consumed.add(partnerIndex);
        const pctRow = isPercentDisplayKey(row.displayKey) ? row : flagged[partnerIndex];
        const absRow = isPercentDisplayKey(row.displayKey) ? flagged[partnerIndex] : row;
        const pctPart = pctRow.range ? `${pctRow.valueUnit}, ref ${pctRow.range}` : pctRow.valueUnit;
        const absPart = absRow.range ? `${absRow.valueUnit}, ref ${absRow.range}` : absRow.valueUnit;
        clauses.push({
          subject: `the ${stem} percentage and absolute ${stem} count`,
          plural: true,
          dir,
          detail: `(${pctPart}; ${absPart})`,
        });
        continue;
      }
    }

    consumed.add(i);
    const refPart = row.range ? ` (ref ${row.range})` : '';
    clauses.push({
      subject: singleRowProseSubject(row),
      plural: false,
      dir,
      detail: `at ${row.valueUnit}${refPart}`,
    });
  }

  return clauses;
}

function formatClauseSentences(clauses: readonly ProseClause[]): string[] {
  const sentences: string[] = [];
  for (let i = 0; i < clauses.length; i += 2) {
    const first = clauses[i];
    const second = clauses[i + 1];
    const verb1 = first.plural ? 'are' : 'is';
    if (!second) {
      sentences.push(`${capitalizeFirst(first.subject)} ${verb1} ${first.dir} range ${first.detail}.`);
      continue;
    }
    if (first.dir === second.dir) {
      sentences.push(
        `${capitalizeFirst(first.subject)} ${verb1} ${first.dir} range ${first.detail}, with ${second.subject} also ${second.dir} range ${second.detail}.`,
      );
    } else {
      const verb2 = second.plural ? 'are' : 'is';
      sentences.push(
        `${capitalizeFirst(first.subject)} ${verb1} ${first.dir} range ${first.detail}, while ${second.subject} ${verb2} ${second.dir} range ${second.detail}.`,
      );
    }
  }
  return sentences;
}

function panelIntroPhrase(panelName: string, panelType?: string): string {
  if (panelType === 'CBC' || /\bcbc\b|complete blood count/i.test(panelName)) return 'This CBC';
  if (panelType === 'Blood Chemistry' || /chemistry/i.test(panelName)) return 'This blood chemistry panel';
  if (panelType === 'Urinalysis' || /urinalysis/i.test(panelName)) return 'This urinalysis';
  return 'This panel';
}

function buildNarrativeParagraph(params: {
  panelName: string;
  panelType?: string;
  totalCount: number;
  flagged: readonly SummaryRowItem[];
  normalCount: number;
  unrankedCount: number;
}): string {
  const { panelName, panelType, totalCount, flagged, normalCount, unrankedCount } = params;
  if (totalCount === 0) {
    return 'No readable parameters extracted from this image.';
  }

  const intro = panelIntroPhrase(panelName, panelType);
  if (flagged.length === 0) {
    if (unrankedCount === 0) {
      return totalCount === 1
        ? `${intro} has 1 extracted parameter, which is within its printed reference range.`
        : `All ${totalCount} extracted parameters are within their printed reference ranges.`;
    }
    if (normalCount === 0) {
      return `No printed reference ranges were detected for the ${totalCount} extracted parameter${totalCount === 1 ? '' : 's'}.`;
    }
    return `No parameters are outside a printed reference range; ${normalCount} ${normalCount === 1 ? 'is' : 'are'} within printed reference range${normalCount === 1 ? '' : 's'} and ${unrankedCount} ${unrankedCount === 1 ? 'has' : 'have'} no printed reference range.`;
  }

  const sentences: string[] = [
    `${intro} has ${flagged.length} of ${totalCount} parameter${totalCount === 1 ? '' : 's'} outside the printed reference range${totalCount === 1 ? '' : 's'}.`,
    ...formatClauseSentences(buildProseClauses(flagged)),
  ];

  if (normalCount > 0 && unrankedCount === 0) {
    sentences.push(
      `The remaining ${normalCount} parameter${normalCount === 1 ? ' is' : 's are'} within ${normalCount === 1 ? 'its' : 'their'} printed reference range${normalCount === 1 ? '' : 's'}.`,
    );
  } else if (normalCount > 0 && unrankedCount > 0) {
    sentences.push(
      `Of the remaining parameters, ${normalCount} ${normalCount === 1 ? 'is' : 'are'} within printed reference range${normalCount === 1 ? '' : 's'} and ${unrankedCount} ${unrankedCount === 1 ? 'has' : 'have'} no printed reference range.`,
    );
  } else if (unrankedCount > 0) {
    sentences.push(
      `The remaining ${unrankedCount} parameter${unrankedCount === 1 ? ' has' : 's have'} no printed reference range.`,
    );
  }

  return sentences.join(' ');
}

function buildFlaggedSection(flagged: readonly SummaryRowItem[]): string | null {
  if (flagged.length === 0) return null;
  const lines = ['Flagged vs. printed range:'];
  for (const row of flagged) {
    const dir = row.effectiveFlag === 'H' ? 'HIGH' : 'LOW';
    const refPart = row.range ? ` (ref ${row.range})` : '';
    lines.push(`• ${dir} — ${row.displayKey}: ${row.valueUnit}${refPart}`);
  }
  return lines.join('\n');
}

/** Format one verified row into a readable `LabResult.metrics` cell string. */
export function formatMetricCell(row: VerifiedLabRow): string {
  const valuePart = formatValueWithUnit(
    row.valueRaw || (row.numericValue !== null ? String(row.numericValue) : ''),
    row.unit,
  );
  const range = formatRange(row);
  const flag = flagWord(row.effectiveFlag);
  const parts: string[] = [];
  if (valuePart) parts.push(valuePart);
  if (range) parts.push(`(Ref ${range})`);
  if (flag) parts.push(`[${flag}]`);
  if (row.needsReview) parts.push('⚠ Check photo');
  return parts.join(' ').trim() || '⚠ Check photo';
}

/** Order rows with needs-review and flagged items first, then build `metrics`. */
export function buildMetricsMap(rows: readonly VerifiedLabRow[]): Record<string, string> {
  const ordered = [...rows].sort((a, b) => {
    const score = (row: VerifiedLabRow) =>
      (row.needsReview ? 0 : 2) + (row.effectiveFlag === 'H' || row.effectiveFlag === 'L' ? 0 : 1);
    return score(a) - score(b);
  });
  const map: Record<string, string> = {};
  for (const row of ordered) {
    map[row.displayKey] = formatMetricCell(row);
  }
  return map;
}

export function buildLabSummary(verified: VerifiedLabExtraction): string {
  const panelTitle = (verified.suggestedPanelName || verified.panelType).trim() || 'Diagnostic Panel';
  const headerParts = [panelTitle];
  if (verified.printedDate?.trim()) headerParts.push(`printed ${verified.printedDate.trim()}`);
  if (verified.rows.length > 0) {
    headerParts.push(`${verified.rows.length} parameter${verified.rows.length === 1 ? '' : 's'} extracted`);
  }

  const sections: string[] = [`${headerParts.join(' — ')}.`];

  const summaryRows: SummaryRowItem[] = verified.rows.map(row => ({
    canonicalCode: row.canonicalCode,
    displayKey: row.displayKey,
    valueUnit: formatValueWithUnit(row.valueRaw || String(row.numericValue ?? ''), row.unit),
    range: formatRange(row),
    effectiveFlag: row.effectiveFlag,
  }));

  const flagged = summaryRows.filter(r => r.effectiveFlag === 'H' || r.effectiveFlag === 'L');
  const normal = summaryRows.filter(r => r.effectiveFlag === 'N');
  const unranked = summaryRows.filter(r => r.effectiveFlag === 'unknown');

  sections.push(
    buildNarrativeParagraph({
      panelName: panelTitle,
      panelType: verified.panelType,
      totalCount: verified.rows.length,
      flagged,
      normalCount: normal.length,
      unrankedCount: unranked.length,
    }),
  );

  const flaggedSection = buildFlaggedSection(flagged);
  if (flaggedSection) sections.push(flaggedSection);

  if (unranked.length > 0) {
    const codes = unranked.slice(0, 10).map(r => r.displayKey).join(', ');
    const extra = unranked.length > 10 ? ` (+${unranked.length - 10} more)` : '';
    sections.push(`No printed range detected: ${unranked.length} (${codes}${extra}).`);
  }

  const reviewLines: string[] = [];
  for (const row of verified.rows) {
    if (row.needsReview) {
      reviewLines.push(`• ${row.displayKey}: ${row.reviewReasons.join('; ')}`);
    }
  }
  for (const note of verified.unreadableNotes) {
    if (note.trim()) reviewLines.push(`• ${note.trim()}`);
  }
  if (reviewLines.length > 0) {
    sections.push(['Needs manual check:', ...reviewLines].join('\n'));
  }

  sections.push(LAB_SUMMARY_FOOTER);
  return sections.join('\n\n');
}

/**
 * Sync the panel name prefix on line 1 of an AI-generated summary when staff
 * edit the record's panel name, without touching manually rewritten headers or
 * the rest of the summary text.
 */
export function syncSummaryPanelName(
  summary: string,
  previousPanelName: string,
  nextPanelName: string,
): string {
  const prev = previousPanelName.trim();
  const next = nextPanelName.trim();
  if (!summary || !prev || !next || prev === next) return summary;

  const newlineIdx = summary.indexOf('\n');
  const firstLine = newlineIdx === -1 ? summary : summary.slice(0, newlineIdx);
  const rest = newlineIdx === -1 ? '' : summary.slice(newlineIdx);

  if (firstLine.startsWith(`${prev} — `)) {
    return `${next}${firstLine.slice(prev.length)}${rest}`;
  }
  if (firstLine === `${prev}.`) {
    return `${next}.${rest}`;
  }
  return summary;
}

function classifyMetricCell(rawValue: string): {
  effective: VerifiedFlag;
  hasCheck: boolean;
  range: string;
  valueUnit: string;
} {
  const trimmed = rawValue.trim();
  const hasCheck = /⚠|check photo/i.test(trimmed);
  const bracketFlag = /\[(High|Low|Normal)\]/i.exec(trimmed)?.[1]?.toLowerCase();
  const rangeMatch = /\(Ref\s*([0-9]+(?:\.[0-9]+)?)\s*[–-]\s*([0-9]+(?:\.[0-9]+)?)\)/i.exec(trimmed);
  const leadingNumber = /^([0-9]+(?:\.[0-9]+)?)/.exec(trimmed)?.[1];

  let effective: VerifiedFlag = 'unknown';
  if (rangeMatch && leadingNumber) {
    const val = Number(leadingNumber);
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);
    if (Number.isFinite(val) && Number.isFinite(low) && Number.isFinite(high) && low <= high) {
      effective = val > high ? 'H' : val < low ? 'L' : 'N';
    }
  }
  if (effective === 'unknown') {
    if (bracketFlag === 'high' || /\bhigh\b/i.test(trimmed)) effective = 'H';
    else if (bracketFlag === 'low' || /\blow\b/i.test(trimmed)) effective = 'L';
    else if (bracketFlag === 'normal' || /\bnormal\b/i.test(trimmed)) effective = 'N';
  }

  const range = rangeMatch ? `${rangeMatch[1]}–${rangeMatch[2]}` : '';
  const valueUnit = trimmed
    .replace(/\s*⚠\s*Check photo/gi, '')
    .replace(/\s*\[(High|Low|Normal)\]/gi, '')
    .replace(/\s*\(Ref\s*[^)]+\)/gi, '')
    .trim();

  return { effective, hasCheck, range, valueUnit };
}

/** Count High/Low parameters from a `LabResult.metrics` map consistently with `rebuildSummaryFromMetrics`. */
export function countFlaggedMetrics(metrics: Record<string, string> | undefined): number {
  if (!metrics) return 0;
  let count = 0;
  for (const [key, rawValue] of Object.entries(metrics)) {
    if (!key.trim() || !rawValue.trim()) continue;
    const { effective } = classifyMetricCell(rawValue);
    if (effective === 'H' || effective === 'L') count++;
  }
  return count;
}

/**
 * Rebuild the Option B summary deterministically from a `LabResult.metrics` map
 * using the same narrative + flagged-bullet format (without enumerating
 * in-range analyte codes).
 */
export function rebuildSummaryFromMetrics(
  panelName: string,
  metrics: Record<string, string>,
  unreadableNotes: readonly string[] = [],
): string {
  const entries = Object.entries(metrics).filter(([key, val]) => key.trim() && val.trim());
  const flagged: SummaryRowItem[] = [];
  let normalCount = 0;
  const unranked: string[] = [];
  const needsCheck: string[] = [];

  for (const [key, rawValue] of entries) {
    const trimmed = rawValue.trim();
    const { canonicalCode } = normalizeAnalyteCode(key);
    const { effective, hasCheck, range, valueUnit } = classifyMetricCell(trimmed);
    if (hasCheck) needsCheck.push(`• ${key}: marked to verify against photo`);

    if (effective === 'H' || effective === 'L') {
      flagged.push({
        canonicalCode,
        displayKey: key,
        valueUnit: valueUnit || trimmed,
        range,
        effectiveFlag: effective,
      });
    } else if (effective === 'N') {
      normalCount++;
    } else {
      unranked.push(key);
    }
  }

  for (const note of unreadableNotes) {
    if (note.trim()) needsCheck.push(`• ${note.trim()}`);
  }

  const panelTitle = panelName.trim() || 'Diagnostic Panel';
  const headerParts = [panelTitle];
  if (entries.length > 0) {
    headerParts.push(`${entries.length} parameter${entries.length === 1 ? '' : 's'} extracted`);
  }

  const sections: string[] = [`${headerParts.join(' — ')}.`];
  sections.push(
    buildNarrativeParagraph({
      panelName: panelTitle,
      totalCount: entries.length,
      flagged,
      normalCount,
      unrankedCount: unranked.length,
    }),
  );

  const flaggedSection = buildFlaggedSection(flagged);
  if (flaggedSection) sections.push(flaggedSection);

  if (unranked.length > 0) {
    const shown = unranked.slice(0, 10).join(', ');
    const extra = unranked.length > 10 ? ` (+${unranked.length - 10} more)` : '';
    sections.push(`No printed range detected: ${unranked.length} (${shown}${extra}).`);
  }

  if (needsCheck.length > 0) {
    sections.push(['Needs manual check:', ...needsCheck].join('\n'));
  }

  sections.push(LAB_SUMMARY_FOOTER);
  return sections.join('\n\n');
}
