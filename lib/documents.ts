import type { ClinicLetterhead, Consultation, PatientRecord } from '@/types';
import type { BillingEntry } from '@/lib/billing';
import { billingLocalTime, formatBillingAmount } from '@/lib/billing-values';
import { patientBalanceDisplay } from '@/lib/end-of-day-values';
import { isValidSignatureDataUrl } from '@/lib/signature';
import { isValidClinicLogoDataUrl } from '@/lib/clinic-logo';
import { formatPetAge } from '@/lib/patient-helpers';

export type PrescriptionItem = {
  id: string;
  name: string;
  quantity: string;
  sig: string;
};

export type PrescriptionDocumentData = {
  clinicName: string;
  letterhead: ClinicLetterhead;
  date: string;
  ownerName: string;
  petName: string;
  speciesBreed: string;
  petAge: string;
  gender: string;
  bodyWeight: string;
  items: PrescriptionItem[];
  followUpNote: string;
  vetName: string;
  prcLicense: string;
  ptrNumber: string;
  tinNumber: string;
  s2Number: string;
  signatureDataUrl?: string;
};

export type DischargeSummaryData = {
  clinicName: string;
  letterhead: ClinicLetterhead;
  date: string;
  ownerName: string;
  petName: string;
  speciesBreed: string;
  petAge: string;
  gender: string;
  bodyWeight: string;
  visitSummary: string;
  medications: PrescriptionItem[];
  homeCareInstructions: string;
  warningSigns: string;
  followUpDate: string;
  vetName: string;
  prcLicense: string;
  signatureDataUrl?: string;
};

export type BillingStatementData = {
  clinicName: string;
  letterhead: ClinicLetterhead;
  patient: PatientRecord;
  entries: BillingEntry[];
  pendingCharges: { label: string; date: string; amountMinor: number }[];
  statementDate: string;
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const contactLine = (letterhead: ClinicLetterhead) => {
  const parts: string[] = [];
  if (letterhead.phone.trim()) parts.push(`Contact #: ${letterhead.phone.trim()}`);
  if (letterhead.email.trim()) parts.push(`Email: ${letterhead.email.trim()}`);
  return parts.join('  ');
};

const safeFileSlug = (value: string) =>
  value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'patient';

export function formatRxDate(isoOrDate?: string): string {
  const parsed = isoOrDate ? new Date(isoOrDate) : new Date();
  const date = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

export function buildPrescriptionDraft({
  clinicName,
  letterhead,
  patient,
  visit,
  vet,
}: {
  clinicName: string;
  letterhead: ClinicLetterhead;
  patient: PatientRecord;
  visit?: Consultation;
  vet?: { name: string; prcLicense?: string; ptrNumber?: string; tinNumber?: string; s2Number?: string };
}): PrescriptionDocumentData {
  const treatments = visit?.treatments ?? [];
  const medLines = treatments.filter(line => line.category === 'Medicine' || line.category === 'Supplies');
  const sourceLines = medLines.length > 0 ? medLines : treatments;
  const items: PrescriptionItem[] = sourceLines.map((line, index) => ({
    id: line.id || `rx-${index + 1}`,
    name: line.itemName,
    quantity: String(line.quantity || 1),
    sig: [line.dose, line.notes].filter(Boolean).join(' — '),
  }));

  const speciesBreed = [patient.species, patient.breed].filter(Boolean).join(' - ');
  return {
    clinicName: clinicName || 'Veterinary Clinic',
    letterhead,
    date: formatRxDate(visit?.occurredAt || visit?.date),
    ownerName: patient.ownerName || '',
    petName: patient.name || '',
    speciesBreed,
    petAge: formatPetAge(patient.birthDate, patient.birthDateEstimated),
    gender: patient.gender || '',
    bodyWeight: patient.weight ? `${patient.weight} kgs` : '',
    items: items.length > 0 ? items : [{ id: 'rx-1', name: '', quantity: '1', sig: '' }],
    followUpNote: visit?.notes?.trim() ?? '',
    vetName: vet?.name || patient.attendingVetName || visit?.staffName || '',
    prcLicense: vet?.prcLicense ?? '',
    ptrNumber: vet?.ptrNumber ?? '',
    tinNumber: vet?.tinNumber ?? '',
    s2Number: vet?.s2Number ?? '',
  };
}

export function buildDischargeDraft({
  clinicName,
  letterhead,
  patient,
  visit,
  vet,
}: {
  clinicName: string;
  letterhead: ClinicLetterhead;
  patient: PatientRecord;
  visit?: Consultation;
  vet?: { name: string; prcLicense?: string };
}): DischargeSummaryData {
  const treatments = visit?.treatments ?? [];
  const medLines = treatments.filter(line => line.category === 'Medicine' || line.category === 'Supplies');
  const medications: PrescriptionItem[] = medLines.map((line, index) => ({
    id: line.id || `dc-${index + 1}`,
    name: line.itemName,
    quantity: String(line.quantity || 1),
    sig: [line.dose, line.notes].filter(Boolean).join(' — '),
  }));

  const speciesBreed = [patient.species, patient.breed].filter(Boolean).join(' - ');
  return {
    clinicName: clinicName || 'Veterinary Clinic',
    letterhead,
    date: formatRxDate(visit?.occurredAt || visit?.date),
    ownerName: patient.ownerName || '',
    petName: patient.name || '',
    speciesBreed,
    petAge: formatPetAge(patient.birthDate, patient.birthDateEstimated),
    gender: patient.gender || '',
    bodyWeight: patient.weight ? `${patient.weight} kgs` : '',
    visitSummary: visit?.notes?.trim() || patient.reason || '',
    medications,
    homeCareInstructions: 'Give all prescribed medications on schedule. Provide fresh water and a calm resting area.',
    warningSigns: 'Contact the clinic promptly if you notice repeated vomiting, refusal to eat for more than 24 hours, labored breathing, lethargy, or worsening symptoms.',
    followUpDate: '',
    vetName: vet?.name || patient.attendingVetName || visit?.staffName || '',
    prcLicense: vet?.prcLicense ?? '',
  };
}

/** Prints self-contained HTML inside a hidden iframe (avoids popup blockers and app chrome). */
function printHtmlDocument(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);

  const cleanup = () => {
    window.setTimeout(() => {
      if (frame.parentNode) frame.parentNode.removeChild(frame);
    }, 1000);
  };

  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      cleanup();
    }
  };
  frame.srcdoc = html;
}

const CLINIC_EMBLEM_SVG = `
<svg width="54" height="54" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M12 28L32 10L52 28V54H12V28Z" stroke="#1f9d8f" stroke-width="3.2" stroke-linejoin="round" fill="none"/>
  <path d="M32 18V26M28 22H36" stroke="#1f9d8f" stroke-width="2.8" stroke-linecap="round"/>
  <circle cx="24" cy="36" r="3" fill="#1f9d8f"/>
  <circle cx="40" cy="36" r="3" fill="#1f9d8f"/>
  <circle cx="29" cy="31" r="2.6" fill="#1f9d8f"/>
  <circle cx="35" cy="31" r="2.6" fill="#1f9d8f"/>
  <path d="M24 44C24 40.5 27.5 38 32 38C36.5 38 40 40.5 40 44C40 46.8 37.8 48.5 35 48.5C33.5 48.5 32.6 47.8 32 47.8C31.4 47.8 30.5 48.5 29 48.5C26.2 48.5 24 46.8 24 44Z" fill="#1f9d8f"/>
</svg>`;

const clinicEmblemHtml = (letterhead: ClinicLetterhead) => {
  if (isValidClinicLogoDataUrl(letterhead.logoDataUrl)) {
    return `<img src="${letterhead.logoDataUrl}" alt="" style="max-width:86px;max-height:60px;object-fit:contain;display:block;" />`;
  }
  return CLINIC_EMBLEM_SVG;
};

type JsPdfInstance = InstanceType<typeof import('jspdf').jsPDF>;

function drawClinicEmblemPdf(doc: JsPdfInstance, x: number, y: number) {
  doc.setDrawColor(31, 157, 143);
  doc.setFillColor(31, 157, 143);
  doc.setLineWidth(2);
  // Clinic house outline
  doc.lines([[18, -15], [18, 15], [0, 24], [-36, 0], [0, -24]], x + 4, y + 19, [1, 1], 'S', true);
  // Cross
  doc.setLineWidth(1.8);
  doc.line(x + 22, y + 10, x + 22, y + 17);
  doc.line(x + 18.5, y + 13.5, x + 25.5, y + 13.5);
  // Paw print
  doc.circle(x + 16, y + 27, 2.2, 'F');
  doc.circle(x + 28, y + 27, 2.2, 'F');
  doc.circle(x + 20, y + 23, 2, 'F');
  doc.circle(x + 24, y + 23, 2, 'F');
  doc.ellipse(x + 22, y + 34, 6.2, 4.4, 'F');
  doc.setDrawColor(0, 0, 0);
  doc.setFillColor(0, 0, 0);
  doc.setLineWidth(0.75);
}

function drawClinicLetterheadPdf(
  doc: JsPdfInstance,
  title: string,
  clinicName: string,
  letterhead: ClinicLetterhead,
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const rightX = pageWidth - 42;
  let drewCustomLogo = false;
  if (isValidClinicLogoDataUrl(letterhead.logoDataUrl)) {
    try {
      const props = doc.getImageProperties(letterhead.logoDataUrl);
      const maxW = 76;
      const maxH = 54;
      const ratio = Math.min(maxW / Math.max(props.width, 1), maxH / Math.max(props.height, 1));
      const drawW = Math.max(1, props.width * ratio);
      const drawH = Math.max(1, props.height * ratio);
      const format = letterhead.logoDataUrl.startsWith('data:image/jpeg')
        ? 'JPEG'
        : letterhead.logoDataUrl.startsWith('data:image/webp')
          ? 'WEBP'
          : 'PNG';
      doc.addImage(letterhead.logoDataUrl, format, 42, 26, drawW, drawH);
      drewCustomLogo = true;
    } catch {
      drewCustomLogo = false;
    }
  }
  if (!drewCustomLogo) {
    drawClinicEmblemPdf(doc, 42, 26);
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(title, rightX, 42, { align: 'right' });

  doc.setFontSize(10.5);
  doc.text(clinicName || 'Veterinary Clinic', rightX, 57, { align: 'right' });

  let y = 70;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  if (letterhead.address.trim()) {
    const addrLines: string[] = doc.splitTextToSize(letterhead.address.trim(), 340);
    for (const line of addrLines) {
      doc.text(line, rightX, y, { align: 'right' });
      y += 12;
    }
  }
  const contact = contactLine(letterhead);
  if (contact) {
    const contactLines: string[] = doc.splitTextToSize(contact, 360);
    for (const line of contactLines) {
      doc.text(line, rightX, y, { align: 'right' });
      y += 12;
    }
  }

  return Math.max(y + 18, 102);
}

export async function exportPrescriptionPdf(data: PrescriptionDocumentData) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  let y = drawClinicLetterheadPdf(doc, 'Prescription', data.clinicName, data.letterhead);

  // Two-column patient / visit metadata with aligned colons (matches clinic Rx sheet)
  const drawField = (label: string, value: string, labelX: number, colonX: number, valueX: number, maxValWidth: number, startY: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(label, labelX, startY);
    doc.text(':', colonX, startY);
    doc.setFont('helvetica', 'normal');
    const wrapped: string[] = value.trim() ? doc.splitTextToSize(value.trim(), maxValWidth) : [''];
    doc.text(wrapped, valueX, startY);
    return startY + Math.max(1, wrapped.length) * 15;
  };

  let leftY = y;
  leftY = drawField('Owner', data.ownerName, marginX, marginX + 56, marginX + 66, 205, leftY);
  leftY = drawField('Pet', data.petName, marginX, marginX + 56, marginX + 66, 205, leftY);
  leftY = drawField('Species', data.speciesBreed, marginX, marginX + 56, marginX + 66, 205, leftY);

  let rightY = y;
  const rightLabelX = 338;
  const rightColonX = 414;
  const rightValueX = 424;
  const rightMaxW = pageWidth - marginX - rightValueX;
  rightY = drawField('Date', data.date, rightLabelX, rightColonX, rightValueX, rightMaxW, rightY);
  rightY = drawField("Pet's Age", data.petAge, rightLabelX, rightColonX, rightValueX, rightMaxW, rightY);
  rightY = drawField('Gender', data.gender, rightLabelX, rightColonX, rightValueX, rightMaxW, rightY);
  rightY = drawField('Body Weight', data.bodyWeight, rightLabelX, rightColonX, rightValueX, rightMaxW, rightY);

  y = Math.max(leftY, rightY) + 12;

  // Classic bold serif Rx symbol
  doc.setFont('times', 'bold');
  doc.setFontSize(34);
  doc.setTextColor(0, 0, 0);
  doc.text('R', marginX, y + 20);
  doc.setFontSize(22);
  doc.text('x', marginX + 20, y + 30);
  y += 50;

  // Numbered prescription items with automatic wrapping and pagination
  const items = data.items.filter(item => item.name.trim() || item.sig.trim());
  const itemX = marginX + 34;
  const sigX = marginX + 60;
  const itemMaxW = pageWidth - marginX - itemX;
  const sigMaxW = pageWidth - marginX - sigX;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);

  items.forEach((item, index) => {
    const qtyText = item.quantity.trim() ? `  Qty: ${item.quantity.trim()}` : '';
    const titleLines: string[] = doc.splitTextToSize(`${index + 1}. ${item.name.trim() || 'Medication'}${qtyText}`, itemMaxW);
    const sigLines: string[] = item.sig.trim() ? doc.splitTextToSize(`Sig.  ${item.sig.trim()}`, sigMaxW) : [];
    const blockHeight = titleLines.length * 14 + (sigLines.length ? sigLines.length * 14 + 2 : 0) + 12;

    if (y + blockHeight > pageHeight - 155) {
      doc.addPage();
      y = 54;
    }

    doc.text(titleLines, itemX, y);
    y += titleLines.length * 14 + 2;
    if (sigLines.length) {
      doc.text(sigLines, sigX, y);
      y += sigLines.length * 14;
    }
    y += 10;
  });

  if (data.followUpNote.trim()) {
    const noteLines: string[] = doc.splitTextToSize(data.followUpNote.trim(), contentWidth - 34);
    if (y + noteLines.length * 14 + 24 > pageHeight - 155) {
      doc.addPage();
      y = 54;
    }
    y += 10;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text(noteLines, itemX, y);
    y += noteLines.length * 14 + 16;
  }

  // Signature and license block (bottom-right, auto-paginates if space is tight)
  const validSig = isValidSignatureDataUrl(data.signatureDataUrl) ? data.signatureDataUrl : null;
  const sigBlockHeight = validSig ? 172 : 132;
  if (y + sigBlockHeight > pageHeight - 40) {
    doc.addPage();
    y = 54;
  }
  const sigTop = Math.max(y + 24, pageHeight - (validSig ? 208 : 172));
  const sigLineLeft = pageWidth - marginX - 245;
  const sigLineRight = pageWidth - marginX;
  const sigCenterX = (sigLineLeft + sigLineRight) / 2;

  let nameY = sigTop + 26;
  if (validSig) {
    try {
      const props = doc.getImageProperties(validSig);
      const maxImgW = 150;
      const maxImgH = 44;
      const ratio = Math.min(maxImgW / Math.max(props.width, 1), maxImgH / Math.max(props.height, 1));
      const drawW = Math.max(1, props.width * ratio);
      const drawH = Math.max(1, props.height * ratio);
      doc.addImage(validSig, 'PNG', sigCenterX - drawW / 2, sigTop + (maxImgH - drawH), drawW, drawH);
      nameY = sigTop + maxImgH + 14;
    } catch {
      // If the browser cannot decode the image properties, continue without blocking PDF export.
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  if (data.vetName.trim()) {
    doc.text(data.vetName.trim(), sigCenterX, nameY, { align: 'center' });
  }
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.8);
  doc.line(sigLineLeft, nameY + 5, sigLineRight, nameY + 5);
  doc.text('Attending Veterinarian', sigCenterX, nameY + 18, { align: 'center' });

  const credRows: [string, string][] = [
    ['PRC License #:', data.prcLicense],
    ['PTR:', data.ptrNumber],
    ['TIN:', data.tinNumber],
    ['S2:', data.s2Number],
  ];
  let credY = nameY + 38;
  const credLabelRightX = sigLineLeft + 112;
  const credValueLeftX = credLabelRightX + 8;
  for (const [label, value] of credRows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(label, credLabelRightX, credY, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    if (value.trim()) {
      doc.text(value.trim(), credValueLeftX + 4, credY);
    }
    doc.setLineWidth(0.6);
    doc.line(credValueLeftX, credY + 3, sigLineRight, credY + 3);
    credY += 16;
  }

  doc.save(`prescription-${safeFileSlug(data.petName)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function printPrescriptionDocument(data: PrescriptionDocumentData) {
  const contact = contactLine(data.letterhead);
  const items = data.items.filter(item => item.name.trim() || item.sig.trim());
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Prescription - ${escapeHtml(data.petName || 'Patient')}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: Arial, Helvetica, sans-serif;
    color: #0f172a;
    background: #fff;
    font-size: 13px;
    line-height: 1.45;
  }
  .page {
    min-height: 262mm;
    display: flex;
    flex-direction: column;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 22px;
  }
  .clinic-info {
    text-align: right;
  }
  .doc-title {
    font-size: 20px;
    font-weight: 700;
    margin: 0 0 2px;
  }
  .clinic-name {
    font-size: 13.5px;
    font-weight: 700;
    margin: 0 0 2px;
  }
  .clinic-meta {
    font-size: 11.5px;
    margin: 0;
    color: #1e293b;
  }
  .meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 28px;
    margin-bottom: 18px;
  }
  .meta-col {
    display: grid;
    grid-template-columns: auto 10px 1fr;
    gap: 4px 6px;
    align-content: start;
  }
  .meta-label { font-weight: 700; white-space: nowrap; }
  .meta-colon { font-weight: 700; text-align: center; }
  .meta-value { word-break: break-word; }
  .rx-symbol {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 46px;
    font-weight: 700;
    line-height: 1;
    margin: 6px 0 18px;
  }
  .rx-list {
    list-style: none;
    margin: 0;
    padding: 0 0 0 38px;
  }
  .rx-item {
    margin-bottom: 14px;
    page-break-inside: avoid;
  }
  .rx-line {
    font-size: 13.5px;
  }
  .rx-sig {
    margin-left: 26px;
    margin-top: 2px;
    font-size: 13.5px;
  }
  .follow-up {
    margin: 22px 0 16px 38px;
    font-size: 13.5px;
    white-space: pre-wrap;
  }
  .signature-wrap {
    margin-top: auto;
    padding-top: 32px;
    display: flex;
    justify-content: flex-end;
    page-break-inside: avoid;
  }
  .signature-block {
    width: 280px;
  }
  .sig-image-wrap {
    display: flex;
    justify-content: center;
    align-items: flex-end;
    min-height: 44px;
    margin-bottom: 2px;
  }
  .sig-image {
    max-width: 190px;
    max-height: 54px;
    object-fit: contain;
    display: block;
  }
  .sig-name {
    text-align: center;
    min-height: 20px;
    padding-bottom: 3px;
    border-bottom: 1px solid #1e293b;
  }
  .sig-role {
    text-align: center;
    margin: 4px 0 14px;
  }
  .cred-grid {
    display: grid;
    grid-template-columns: 115px 1fr;
    gap: 6px 8px;
    align-items: end;
    font-size: 12.5px;
  }
  .cred-label {
    font-weight: 700;
    text-align: right;
  }
  .cred-val {
    border-bottom: 1px solid #1e293b;
    min-height: 18px;
    padding: 0 4px 1px;
  }
</style>
</head>
<body>
  <div class="page">
    <header class="header">
      <div>${clinicEmblemHtml(data.letterhead)}</div>
      <div class="clinic-info">
        <p class="doc-title">Prescription</p>
        <p class="clinic-name">${escapeHtml(data.clinicName || 'Veterinary Clinic')}</p>
        ${data.letterhead.address.trim() ? `<p class="clinic-meta">${escapeHtml(data.letterhead.address.trim())}</p>` : ''}
        ${contact ? `<p class="clinic-meta">${escapeHtml(contact)}</p>` : ''}
      </div>
    </header>

    <section class="meta-grid">
      <div class="meta-col">
        <span class="meta-label">Owner</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.ownerName)}</span>
        <span class="meta-label">Pet</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.petName)}</span>
        <span class="meta-label">Species</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.speciesBreed)}</span>
      </div>
      <div class="meta-col">
        <span class="meta-label">Date</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.date)}</span>
        <span class="meta-label">Pet's Age</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.petAge)}</span>
        <span class="meta-label">Gender:</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.gender)}</span>
        <span class="meta-label">Body Weight</span><span class="meta-colon">:</span><span class="meta-value">${escapeHtml(data.bodyWeight)}</span>
      </div>
    </section>

    <div class="rx-symbol">&#8478;</div>

    <ol class="rx-list">
      ${items.map((item, idx) => `
        <li class="rx-item">
          <div class="rx-line">${idx + 1}. ${escapeHtml(item.name.trim() || 'Medication')}${item.quantity.trim() ? ` &nbsp;Qty: ${escapeHtml(item.quantity.trim())}` : ''}</div>
          ${item.sig.trim() ? `<div class="rx-sig">Sig. &nbsp;${escapeHtml(item.sig.trim())}</div>` : ''}
        </li>
      `).join('')}
    </ol>

    ${data.followUpNote.trim() ? `<p class="follow-up">${escapeHtml(data.followUpNote.trim())}</p>` : ''}

    <footer class="signature-wrap">
      <div class="signature-block">
        ${isValidSignatureDataUrl(data.signatureDataUrl) ? `<div class="sig-image-wrap"><img class="sig-image" src="${data.signatureDataUrl}" alt="" /></div>` : ''}
        <div class="sig-name">${escapeHtml(data.vetName.trim())}</div>
        <div class="sig-role">Attending Veterinarian</div>
        <div class="cred-grid">
          <span class="cred-label">PRC License #:</span><span class="cred-val">${escapeHtml(data.prcLicense.trim())}</span>
          <span class="cred-label">PTR:</span><span class="cred-val">${escapeHtml(data.ptrNumber.trim())}</span>
          <span class="cred-label">TIN:</span><span class="cred-val">${escapeHtml(data.tinNumber.trim())}</span>
          <span class="cred-label">S2:</span><span class="cred-val">${escapeHtml(data.s2Number.trim())}</span>
        </div>
      </div>
    </footer>
  </div>
</body>
</html>`;
  printHtmlDocument(html);
}

const entryKindLabel = (entry: BillingEntry): string => {
  switch (entry.kind) {
    case 'charge': return 'Charge';
    case 'payment': return 'Payment';
    case 'opening': return 'Opening balance';
    case 'opening-correction': return 'Opening correction';
    case 'unitemized-settlement': return 'Paid in full';
    case 'reversal': return 'Reversal';
  }
};

const entryDetailText = (entry: BillingEntry, reversed: Set<string>): string => {
  const suffix = reversed.has(entry.id) ? ' [Reversed]' : '';
  switch (entry.kind) {
    case 'charge': {
      const items = entry.lines
        .filter(line => !entry.consultationId || line.unitPriceMinor > 0)
        .map(line => `${line.quantity} x ${line.itemName}`)
        .join(', ');
      return `${items || 'Clinic charge'}${entry.consultationId ? ' (Visit)' : ''}${suffix}`;
    }
    case 'payment':
      return `${entry.method.replace('-', ' ')}${entry.reference ? ` · Ref: ${entry.reference}` : ''}${entry.note ? ` · ${entry.note}` : ''}${suffix}`;
    case 'opening':
      return `Verified against ${entry.source}${entry.reason ? ` · ${entry.reason}` : ''}`;
    case 'opening-correction':
      return `${entry.source} · ${entry.reason}`;
    case 'unitemized-settlement':
      return `Settled on ${billingLocalTime(entry.businessDayMs).slice(0, 10)}${suffix}`;
    case 'reversal':
      return `Reversal: ${entry.reason}`;
  }
};

function computeStatementSummary(entries: BillingEntry[], patient: PatientRecord) {
  const reversed = new Set(entries.flatMap(entry => entry.kind === 'reversal' ? [entry.originalEntryId] : []));
  let totalBilledMinor = patient.billing?.openingMinor ?? 0;
  let totalPaidMinor = 0;
  for (const entry of entries) {
    if (reversed.has(entry.id)) continue;
    if (entry.kind === 'charge') totalBilledMinor += entry.amountMinor;
    if (entry.kind === 'payment' || entry.kind === 'unitemized-settlement') totalPaidMinor += entry.amountMinor;
  }
  return { reversed, totalBilledMinor, totalPaidMinor };
}

export async function exportBillingStatementPdf(data: BillingStatementData) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' }) as JsPdfInstance & { lastAutoTable?: { finalY: number } };
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;

  let y = drawClinicLetterheadPdf(doc, 'Statement of Account', data.clinicName, data.letterhead);
  const { reversed, totalBilledMinor, totalPaidMinor } = computeStatementSummary(data.entries, data.patient);
  const balanceInfo = patientBalanceDisplay(data.patient);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Owner: ${data.patient.ownerName || 'Not recorded'}`, marginX, y);
  doc.text(`Date: ${data.statementDate}`, pageWidth - marginX, y, { align: 'right' });
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.text(`Patient: ${data.patient.name} (${[data.patient.species, data.patient.breed].filter(Boolean).join(' - ')}) · ${data.patient.id}`, marginX, y);
  doc.text(`Balance: ${balanceInfo.amount ?? balanceInfo.text}`, pageWidth - marginX, y, { align: 'right' });
  y += 18;

  if (data.patient.billing) {
    const boxW = (pageWidth - marginX * 2 - 16) / 3;
    const boxes: [string, string][] = [
      ['TOTAL BILLED', formatBillingAmount(totalBilledMinor)],
      ['TOTAL PAID', formatBillingAmount(totalPaidMinor)],
      ['OUTSTANDING BALANCE', formatBillingAmount(data.patient.billing.balanceMinor)],
    ];
    boxes.forEach(([label, val], idx) => {
      const bx = marginX + idx * (boxW + 8);
      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(bx, y, boxW, 42, 4, 4, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(label, bx + 10, y + 15);
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(val, bx + 10, y + 32);
    });
    y += 56;
  }

  const orderedEntries = [...data.entries].sort((a, b) => a.seq - b.seq);
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 48 },
    headStyles: { fillColor: [22, 62, 50], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    head: [['Date (Manila)', 'Type', 'Details', 'Amount', 'Balance']],
    body: orderedEntries.length
      ? orderedEntries.map(entry => [
          billingLocalTime(entry.recordedAtMs).replace('T', ' '),
          entryKindLabel(entry),
          entryDetailText(entry, reversed),
          formatBillingAmount(entry.amountMinor),
          formatBillingAmount(entry.balanceAfterMinor),
        ])
      : [['-', 'No posted entries', 'No posted ledger entries recorded yet.', '-', balanceInfo.amount ?? balanceInfo.text]],
  });

  let finalY = (doc.lastAutoTable?.finalY ?? y) + 18;
  if (data.pendingCharges.length > 0) {
    if (finalY > pageHeight - 100) {
      doc.addPage();
      finalY = 50;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Pending visit charges (not yet posted to ledger)', marginX, finalY);
    autoTable(doc, {
      startY: finalY + 8,
      margin: { left: marginX, right: marginX, bottom: 48 },
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
      head: [['Visit', 'Date', 'Pending Amount']],
      body: data.pendingCharges.map(item => [item.label, item.date, formatBillingAmount(item.amountMinor)]),
    });
    finalY = (doc.lastAutoTable?.finalY ?? finalY) + 16;
  }

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Statement of recorded clinic billing entries. Not an official tax invoice.', marginX, pageHeight - 24);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - marginX, pageHeight - 24, { align: 'right' });
  }

  doc.save(`billing-statement-${safeFileSlug(data.patient.name)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function printBillingStatementDocument(data: BillingStatementData) {
  const contact = contactLine(data.letterhead);
  const { reversed, totalBilledMinor, totalPaidMinor } = computeStatementSummary(data.entries, data.patient);
  const balanceInfo = patientBalanceDisplay(data.patient);
  const orderedEntries = [...data.entries].sort((a, b) => a.seq - b.seq);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Statement of Account - ${escapeHtml(data.patient.name)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; background: #fff; font-size: 12.5px; line-height: 1.45; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 18px; }
  .clinic-info { text-align: right; }
  .doc-title { font-size: 20px; font-weight: 700; margin: 0 0 2px; }
  .clinic-name { font-size: 13.5px; font-weight: 700; margin: 0 0 2px; }
  .clinic-meta { font-size: 11.5px; margin: 0; color: #1e293b; }
  .meta-row { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 14px; border-top: 1px solid #cbd5e1; padding-top: 10px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; background: #f8fafc; }
  .kpi-label { font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase; }
  .kpi-val { font-size: 15px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th { background: #163e32; color: #fff; text-align: left; padding: 7px 8px; font-size: 11px; }
  td { border-bottom: 1px solid #e2e8f0; padding: 7px 8px; font-size: 11.5px; vertical-align: top; }
  tr:nth-child(even) td { background: #f8fafc; }
  .num { text-align: right; white-space: nowrap; }
  .note { font-size: 10.5px; color: #64748b; margin-top: 18px; }
</style>
</head>
<body>
  <header class="header">
    <div>${clinicEmblemHtml(data.letterhead)}</div>
    <div class="clinic-info">
      <p class="doc-title">Statement of Account</p>
      <p class="clinic-name">${escapeHtml(data.clinicName || 'Veterinary Clinic')}</p>
      ${data.letterhead.address.trim() ? `<p class="clinic-meta">${escapeHtml(data.letterhead.address.trim())}</p>` : ''}
      ${contact ? `<p class="clinic-meta">${escapeHtml(contact)}</p>` : ''}
    </div>
  </header>

  <div class="meta-row">
    <div>
      <div><strong>Owner:</strong> ${escapeHtml(data.patient.ownerName || 'Not recorded')}</div>
      <div><strong>Patient:</strong> ${escapeHtml(data.patient.name)} (${escapeHtml([data.patient.species, data.patient.breed].filter(Boolean).join(' - '))}) · ${escapeHtml(data.patient.id)}</div>
    </div>
    <div style="text-align:right">
      <div><strong>Date:</strong> ${escapeHtml(data.statementDate)}</div>
      <div><strong>Current Balance:</strong> ${escapeHtml(balanceInfo.amount ?? balanceInfo.text)}</div>
    </div>
  </div>

  ${data.patient.billing ? `
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Total Billed</div><div class="kpi-val">${escapeHtml(formatBillingAmount(totalBilledMinor))}</div></div>
      <div class="kpi"><div class="kpi-label">Total Paid</div><div class="kpi-val">${escapeHtml(formatBillingAmount(totalPaidMinor))}</div></div>
      <div class="kpi"><div class="kpi-label">Outstanding Balance</div><div class="kpi-val">${escapeHtml(formatBillingAmount(data.patient.billing.balanceMinor))}</div></div>
    </div>
  ` : ''}

  <table>
    <thead>
      <tr><th>Date (Manila)</th><th>Type</th><th>Details</th><th class="num">Amount</th><th class="num">Balance</th></tr>
    </thead>
    <tbody>
      ${orderedEntries.length ? orderedEntries.map(entry => `
        <tr>
          <td style="white-space:nowrap">${escapeHtml(billingLocalTime(entry.recordedAtMs).replace('T', ' '))}</td>
          <td>${escapeHtml(entryKindLabel(entry))}</td>
          <td>${escapeHtml(entryDetailText(entry, reversed))}</td>
          <td class="num">${escapeHtml(formatBillingAmount(entry.amountMinor))}</td>
          <td class="num">${escapeHtml(formatBillingAmount(entry.balanceAfterMinor))}</td>
        </tr>
      `).join('') : `<tr><td colspan="5">No posted ledger entries recorded yet.</td></tr>`}
    </tbody>
  </table>

  ${data.pendingCharges.length ? `
    <p style="font-weight:700;margin:0 0 6px;">Pending visit charges (not yet posted to ledger)</p>
    <table>
      <thead><tr><th>Visit</th><th>Date</th><th class="num">Pending Amount</th></tr></thead>
      <tbody>
        ${data.pendingCharges.map(item => `
          <tr>
            <td>${escapeHtml(item.label)}</td>
            <td>${escapeHtml(item.date)}</td>
            <td class="num">${escapeHtml(formatBillingAmount(item.amountMinor))}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  ` : ''}

  <p class="note">Statement of recorded clinic billing entries. Not an official tax invoice.</p>
</body>
</html>`;
  printHtmlDocument(html);
}

export async function exportDischargeSummaryPdf(data: DischargeSummaryData) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  let y = drawClinicLetterheadPdf(doc, 'Discharge & Home Care Summary', data.clinicName, data.letterhead);

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 54) {
      doc.addPage();
      y = 50;
    }
  };

  // Patient metadata bar
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, y, contentWidth, 56, 6, 6, 'FD');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(`Owner: `, marginX + 12, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.text(data.ownerName || '—', marginX + 52, y + 18);
  doc.setFont('helvetica', 'bold');
  doc.text(`Pet: `, marginX + 12, y + 34);
  doc.setFont('helvetica', 'normal');
  doc.text([data.petName, data.speciesBreed].filter(Boolean).join(' · ') || '—', marginX + 38, y + 34);
  doc.setFont('helvetica', 'bold');
  doc.text(`Age / Weight: `, marginX + 12, y + 48);
  doc.setFont('helvetica', 'normal');
  doc.text([data.petAge, data.gender, data.bodyWeight].filter(Boolean).join(' · ') || '—', marginX + 82, y + 48);

  doc.setFont('helvetica', 'bold');
  doc.text(`Date: ${data.date}`, pageWidth - marginX - 12, y + 18, { align: 'right' });
  y += 74;

  const drawSection = (heading: string, body: string, accentRgb: [number, number, number] = [22, 62, 50]) => {
    if (!body.trim()) return;
    const lines: string[] = doc.splitTextToSize(body.trim(), contentWidth);
    ensureSpace(26 + lines.length * 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...accentRgb);
    doc.text(heading, marginX, y);
    y += 6;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(lines, marginX, y);
    y += lines.length * 14 + 14;
  };

  drawSection('Visit Summary', data.visitSummary);

  const meds = data.medications.filter(item => item.name.trim() || item.sig.trim());
  if (meds.length > 0) {
    ensureSpace(44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(22, 62, 50);
    doc.text('Take-Home Medications', marginX, y);
    y += 6;
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 14;
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    meds.forEach((med, idx) => {
      const qty = med.quantity.trim() ? ` (Qty: ${med.quantity.trim()})` : '';
      const titleLines: string[] = doc.splitTextToSize(`${idx + 1}. ${med.name.trim() || 'Medication'}${qty}`, contentWidth - 10);
      const sigLines: string[] = med.sig.trim() ? doc.splitTextToSize(med.sig.trim(), contentWidth - 26) : [];
      ensureSpace(titleLines.length * 14 + sigLines.length * 14 + 10);
      doc.setFont('helvetica', 'bold');
      doc.text(titleLines, marginX + 6, y);
      y += titleLines.length * 14 + 2;
      if (sigLines.length) {
        doc.setFont('helvetica', 'normal');
        doc.text(sigLines, marginX + 20, y);
        y += sigLines.length * 14;
      }
      y += 6;
    });
    y += 8;
  }

  drawSection('Home Care & Feeding Instructions', data.homeCareInstructions);
  drawSection('When to Contact the Clinic Immediately', data.warningSigns, [153, 27, 27]);
  if (data.followUpDate.trim()) {
    drawSection('Follow-Up / Recheck', data.followUpDate);
  }

  // Signature block
  const validSig = isValidSignatureDataUrl(data.signatureDataUrl) ? data.signatureDataUrl : null;
  ensureSpace(validSig ? 120 : 80);
  const sigTop = Math.max(y + 18, pageHeight - (validSig ? 148 : 110));
  const sigLineLeft = pageWidth - marginX - 230;
  const sigLineRight = pageWidth - marginX;
  const sigCenterX = (sigLineLeft + sigLineRight) / 2;

  let nameY = sigTop + 20;
  if (validSig) {
    try {
      const props = doc.getImageProperties(validSig);
      const ratio = Math.min(145 / Math.max(props.width, 1), 42 / Math.max(props.height, 1));
      const drawW = Math.max(1, props.width * ratio);
      const drawH = Math.max(1, props.height * ratio);
      doc.addImage(validSig, 'PNG', sigCenterX - drawW / 2, sigTop + (42 - drawH), drawW, drawH);
      nameY = sigTop + 56;
    } catch {
      // Ignore decode failure
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  if (data.vetName.trim()) {
    doc.text(data.vetName.trim(), sigCenterX, nameY, { align: 'center' });
  }
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.8);
  doc.line(sigLineLeft, nameY + 5, sigLineRight, nameY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Attending Veterinarian', sigCenterX, nameY + 18, { align: 'center' });
  if (data.prcLicense.trim()) {
    doc.text(`PRC License #: ${data.prcLicense.trim()}`, sigCenterX, nameY + 32, { align: 'center' });
  }

  doc.save(`discharge-summary-${safeFileSlug(data.petName)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function printDischargeSummaryDocument(data: DischargeSummaryData) {
  const contact = contactLine(data.letterhead);
  const meds = data.medications.filter(item => item.name.trim() || item.sig.trim());
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Discharge & Home Care Summary - ${escapeHtml(data.petName || 'Patient')}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; background: #fff; font-size: 13px; line-height: 1.5; }
  .page { min-height: 262mm; display: flex; flex-direction: column; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 18px; }
  .clinic-info { text-align: right; }
  .doc-title { font-size: 19px; font-weight: 700; margin: 0 0 2px; color: #163e32; }
  .clinic-name { font-size: 13.5px; font-weight: 700; margin: 0 0 2px; }
  .clinic-meta { font-size: 11.5px; margin: 0; color: #1e293b; }
  .patient-box { display: grid; grid-template-columns: 1fr auto; gap: 8px 18px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc; padding: 12px 14px; margin-bottom: 18px; }
  .section { margin-bottom: 16px; page-break-inside: avoid; }
  .section h2 { font-size: 13.5px; font-weight: 700; color: #163e32; margin: 0 0 6px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; }
  .section.warn h2 { color: #991b1b; border-color: #fecaca; }
  .section.warn .warn-box { background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 10px 12px; color: #7f1d1d; }
  .prose { margin: 0; white-space: pre-wrap; }
  .med-list { list-style: none; padding: 0; margin: 0; }
  .med-list li { margin-bottom: 10px; padding-left: 8px; }
  .med-name { font-weight: 700; }
  .med-sig { margin-left: 16px; color: #334155; }
  .signature-wrap { margin-top: auto; padding-top: 28px; display: flex; justify-content: flex-end; page-break-inside: avoid; }
  .signature-block { width: 260px; text-align: center; }
  .sig-image-wrap { display: flex; justify-content: center; align-items: flex-end; min-height: 44px; margin-bottom: 2px; }
  .sig-image { max-width: 185px; max-height: 52px; object-fit: contain; display: block; }
  .sig-name { font-weight: 700; min-height: 20px; padding-bottom: 3px; border-bottom: 1px solid #1e293b; }
  .sig-role { margin-top: 4px; font-size: 12px; color: #334155; }
</style>
</head>
<body>
  <div class="page">
    <header class="header">
      <div>${clinicEmblemHtml(data.letterhead)}</div>
      <div class="clinic-info">
        <p class="doc-title">Discharge &amp; Home Care Summary</p>
        <p class="clinic-name">${escapeHtml(data.clinicName || 'Veterinary Clinic')}</p>
        ${data.letterhead.address.trim() ? `<p class="clinic-meta">${escapeHtml(data.letterhead.address.trim())}</p>` : ''}
        ${contact ? `<p class="clinic-meta">${escapeHtml(contact)}</p>` : ''}
      </div>
    </header>

    <section class="patient-box">
      <div>
        <div><strong>Owner:</strong> ${escapeHtml(data.ownerName || '—')}</div>
        <div><strong>Pet:</strong> ${escapeHtml([data.petName, data.speciesBreed].filter(Boolean).join(' · ') || '—')}</div>
        <div><strong>Details:</strong> ${escapeHtml([data.petAge, data.gender, data.bodyWeight].filter(Boolean).join(' · ') || '—')}</div>
      </div>
      <div style="text-align:right">
        <div><strong>Date:</strong> ${escapeHtml(data.date)}</div>
      </div>
    </section>

    ${data.visitSummary.trim() ? `
      <section class="section">
        <h2>Visit Summary</h2>
        <p class="prose">${escapeHtml(data.visitSummary.trim())}</p>
      </section>
    ` : ''}

    ${meds.length ? `
      <section class="section">
        <h2>Take-Home Medications</h2>
        <ol class="med-list">
          ${meds.map((med, idx) => `
            <li>
              <div class="med-name">${idx + 1}. ${escapeHtml(med.name.trim() || 'Medication')}${med.quantity.trim() ? ` (Qty: ${escapeHtml(med.quantity.trim())})` : ''}</div>
              ${med.sig.trim() ? `<div class="med-sig">${escapeHtml(med.sig.trim())}</div>` : ''}
            </li>
          `).join('')}
        </ol>
      </section>
    ` : ''}

    ${data.homeCareInstructions.trim() ? `
      <section class="section">
        <h2>Home Care &amp; Feeding Instructions</h2>
        <p class="prose">${escapeHtml(data.homeCareInstructions.trim())}</p>
      </section>
    ` : ''}

    ${data.warningSigns.trim() ? `
      <section class="section warn">
        <h2>When to Contact the Clinic Immediately</h2>
        <div class="warn-box prose">${escapeHtml(data.warningSigns.trim())}</div>
      </section>
    ` : ''}

    ${data.followUpDate.trim() ? `
      <section class="section">
        <h2>Follow-Up / Recheck</h2>
        <p class="prose">${escapeHtml(data.followUpDate.trim())}</p>
      </section>
    ` : ''}

    <footer class="signature-wrap">
      <div class="signature-block">
        ${isValidSignatureDataUrl(data.signatureDataUrl) ? `<div class="sig-image-wrap"><img class="sig-image" src="${data.signatureDataUrl}" alt="" /></div>` : ''}
        <div class="sig-name">${escapeHtml(data.vetName.trim())}</div>
        <div class="sig-role">Attending Veterinarian${data.prcLicense.trim() ? ` · PRC #${escapeHtml(data.prcLicense.trim())}` : ''}</div>
      </div>
    </footer>
  </div>
</body>
</html>`;
  printHtmlDocument(html);
}
