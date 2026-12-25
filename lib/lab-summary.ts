// Deterministic Option B summary builder and formatted metrics serializer.
//
// Pure TypeScript — runs offline, live-updates whenever staff edit metric rows,
// and guarantees zero diagnostic or prescriptive language.

import { lookupAnalyteInfo } from '@/lib/lab-dictionary';
import { normalizeAnalyteCode, type VerifiedFlag, type VerifiedLabExtraction, type VerifiedLabRow } from '@/lib/lab-verifier';

export const LAB_SUMMARY_FOOTER =
  'AI-extracted readout from uploaded printout — not a diagnosis or treatment recommendation. Vet review required.';

const flagWord = (flag: VerifiedFlag): string => {
  if (flag === 'H') return 'High';
  if (flag === 'L') return 'Low';
  if (flag === 'N') return 'Normal';
  return '';
};

const formatRange = (row: Pick<VerifiedLabRow, 'refLow' | 'refHigh' | 'refRaw'>): string => {
  if (row.refLow !== null && row.refHigh !== null) {
    return `${row.refLow}–${row.refHigh}`;
  }
  return row.refRaw?.trim() ?? '';
};

/** Format one verified row into a readable `LabResult.metrics` cell string. */
export function formatMetricCell(row: VerifiedLabRow): string {
  const valuePart = [row.valueRaw || (row.numericValue !== null ? String(row.numericValue) : ''), row.unit]
    .filter(Boolean)
    .join(' ')
    .trim();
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
  const headerParts = [verified.suggestedPanelName || verified.panelType];
  if (verified.printedDate) headerParts.push(`Printed: ${verified.printedDate}`);
  if (verified.rows.length > 0) {
    headerParts.push(`${verified.rows.length} parameter${verified.rows.length === 1 ? '' : 's'} extracted`);
  }

  const lines: string[] = [headerParts.join(' · ')];

  if (verified.rows.length === 0) {
    lines.push('No readable parameters extracted from this image.');
  } else {
    const flagged = verified.rows.filter(r => r.effectiveFlag === 'H' || r.effectiveFlag === 'L');
    const normal = verified.rows.filter(r => r.effectiveFlag === 'N');
    const unranked = verified.rows.filter(r => r.effectiveFlag === 'unknown');

    if (flagged.length > 0) {
      lines.push('Flagged vs. printed range:');
      for (const row of flagged) {
        const valueUnit = [row.valueRaw || String(row.numericValue ?? ''), row.unit].filter(Boolean).join(' ');
        const range = formatRange(row);
        const dir = row.effectiveFlag === 'H' ? 'High' : 'Low';
        const refText = range ? `Ref ${range}, ${dir}` : dir;
        const info = lookupAnalyteInfo(row.canonicalCode);
        const context = info
          ? info.neutralContext
          : `flagged ${dir.toLowerCase()} vs. printed range`;
        lines.push(`• ${row.displayKey}: ${valueUnit} (${refText}) — ${context}`);
      }
    }

    if (normal.length > 0) {
      const codes = normal.slice(0, 12).map(r => r.displayKey).join(', ');
      const extra = normal.length > 12 ? ` (+${normal.length - 12} more)` : '';
      lines.push(`Within printed range: ${normal.length} parameter${normal.length === 1 ? '' : 's'} (${codes}${extra}).`);
    }

    if (unranked.length > 0) {
      const codes = unranked.slice(0, 10).map(r => r.displayKey).join(', ');
      const extra = unranked.length > 10 ? ` (+${unranked.length - 10} more)` : '';
      lines.push(`No printed range detected: ${unranked.length} (${codes}${extra}).`);
    }
  }

  const reviewLines: string[] = [];
  for (const row of verified.rows) {
    if (row.needsReview) {
      reviewLines.push(`• ${row.displayKey}: ${row.reviewReasons.join('; ')}`);
    }
  }
  for (const note of verified.unreadableNotes) {
    reviewLines.push(`• ${note}`);
  }
  if (reviewLines.length > 0) {
    lines.push('Needs manual check:');
    lines.push(...reviewLines);
  }

  lines.push(LAB_SUMMARY_FOOTER);
  return lines.join('\n');
}

function classifyMetricCell(rawValue: string): { effective: VerifiedFlag; hasCheck: boolean } {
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
  return { effective, hasCheck };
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
 * Rebuild the Option B summary deterministically from edited `LabResult.metrics`
 * strings so manual row fixes refresh the summary offline immediately.
 */
export function rebuildSummaryFromMetrics(
  panelName: string,
  metrics: Record<string, string>,
  unreadableNotes: readonly string[] = [],
): string {
  const entries = Object.entries(metrics).filter(([key, val]) => key.trim() && val.trim());
  const flagged: string[] = [];
  const normal: string[] = [];
  const other: string[] = [];
  const needsCheck: string[] = [];

  for (const [key, rawValue] of entries) {
    const trimmed = rawValue.trim();
    const { canonicalCode } = normalizeAnalyteCode(key);
    const { effective, hasCheck } = classifyMetricCell(trimmed);
    if (hasCheck) needsCheck.push(`• ${key}: marked to verify against photo`);

    if (effective === 'H' || effective === 'L') {
      const info = lookupAnalyteInfo(canonicalCode);
      const context = info ? info.neutralContext : `flagged ${effective === 'H' ? 'high' : 'low'} vs. printed range`;
      const baseVal = trimmed
        .replace(/\s*⚠\s*Check photo/gi, '')
        .replace(/\s*\[(High|Low|Normal)\]/gi, '')
        .trim();
      const flagLabel = effective === 'H' ? 'High' : 'Low';
      flagged.push(`• ${key}: ${baseVal} [${flagLabel}] — ${context}`);
    } else if (effective === 'N') {
      normal.push(key);
    } else {
      other.push(key);
    }
  }

  for (const note of unreadableNotes) {
    if (note.trim()) needsCheck.push(`• ${note.trim()}`);
  }

  const lines: string[] = [
    `${panelName.trim() || 'Diagnostic Panel'} · ${entries.length} parameter${entries.length === 1 ? '' : 's'}`,
  ];

  if (entries.length === 0) {
    lines.push('No readable parameters extracted from this image.');
  } else {
    if (flagged.length > 0) {
      lines.push('Flagged vs. printed range:');
      lines.push(...flagged);
    }
    if (normal.length > 0) {
      const shown = normal.slice(0, 12).join(', ');
      const extra = normal.length > 12 ? ` (+${normal.length - 12} more)` : '';
      lines.push(`Within printed range: ${normal.length} parameter${normal.length === 1 ? '' : 's'} (${shown}${extra}).`);
    }
    if (other.length > 0) {
      const shown = other.slice(0, 10).join(', ');
      const extra = other.length > 10 ? ` (+${other.length - 10} more)` : '';
      lines.push(`Recorded without printed range: ${other.length} (${shown}${extra}).`);
    }
  }

  if (needsCheck.length > 0) {
    lines.push('Needs manual check:');
    lines.push(...needsCheck);
  }

  lines.push(LAB_SUMMARY_FOOTER);
  return lines.join('\n');
}
