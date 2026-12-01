import type { Consultation, InventoryItem, PatientRecord } from '@/types';
import type { PaymentReceipt } from '@/lib/billing';
import { billingLocalTime, formatBillingAmount } from '@/lib/billing-values';
import { consultationAttribution, indexPatientNames } from '@/lib/consultation-values';
import { isStockedCategory } from '@/lib/stock-alert-values';
import { formatCloseMinor, patientBalanceDisplay, patientBalanceRow, summarizeBalances } from '@/lib/end-of-day-values';

const currency = (value: number) =>
  `PHP ${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

const text = (value: unknown) =>
  value === undefined || value === null || value === '' ? '-' : String(value);

type PdfDoc = InstanceType<typeof import('jspdf').jsPDF> & {
  lastAutoTable?: { finalY: number };
};

const stamp = () => new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });

const addHeader = (doc: PdfDoc, clinicName: string, title: string, subtitle: string) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(clinicName || 'Clinic', 40, 46);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text(title, 40, 66);

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 40, 80);
  doc.text(`Generated ${stamp()}`, pageWidth - 40, 46, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(40, 90, pageWidth - 40, 90);
};

const addFooters = (doc: PdfDoc) => {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('VetCloudPro', 40, pageHeight - 24);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - 40, pageHeight - 24, { align: 'right' });
  }
};

export async function exportPaymentReceiptPdf(receipt: PaymentReceipt) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt' });
  const w = doc.internal.pageSize.getWidth() - 80;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Payment acknowledgment', 40, 48);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  let y = 76;
  const lines = [
    `Receipt ID: ${receipt.id}`,
    `Clinic: ${receipt.clinicName}`,
    `Patient: ${receipt.patientName}`,
    `Received: ${billingLocalTime(receipt.occurredAtMs).replace('T', ' ')} ${receipt.timeZone}`,
    `Method: ${receipt.method.replace('-', ' ')}`,
    `Amount paid: ${formatBillingAmount(receipt.amountMinor)}`,
    `Balance immediately after payment: ${formatBillingAmount(receipt.balanceAfterMinor)}`,
    ...(receipt.reversed ? ['REVERSED — this payment entry was reversed in the clinic ledger.'] : []),
    'Acknowledgment of a recorded payment. Not a tax invoice.',
  ];
  for (const line of lines) {
    const wrapped: string[] = doc.splitTextToSize(line.replace('—', '-'), w);
    doc.text(wrapped, 40, y);
    y += wrapped.length * 15 + 5;
  }
  addFooters(doc);
  doc.save(`payment-${receipt.id}.pdf`);
}

const tableTheme = {
  headStyles: { fillColor: [15, 23, 42] as [number, number, number], textColor: 255, fontSize: 8 },
  bodyStyles: { fontSize: 8, textColor: [51, 65, 85] as [number, number, number] },
  alternateRowStyles: { fillColor: [248, 250, 252] as [number, number, number] },
  margin: { left: 40, right: 40, bottom: 42 }
};

function writeWrappedText(doc: PdfDoc, value: string, y: number, lineHeight: number) {
  const lines: string[] = doc.splitTextToSize(value, doc.internal.pageSize.getWidth() - 80);
  for (const line of lines) {
    if (y > doc.internal.pageSize.getHeight() - tableTheme.margin.bottom) {
      doc.addPage();
      y = 50;
    }
    doc.text(line, 40, y);
    y += lineHeight;
  }
  return y;
}

export const exportInventoryPdf = async ({
  clinicName,
  items
}: {
  clinicName: string;
  items: InventoryItem[];
}) => {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);

  const doc = new jsPDF({ unit: 'pt', format: 'a4' }) as PdfDoc;
  const stocked = items.filter(item => isStockedCategory(item.category));
  const stockValue = stocked.reduce((total, item) => total + item.stock * item.buyingPrice, 0);
  const retailValue = stocked.reduce((total, item) => total + item.stock * item.sellingPrice, 0);
  const lowStock = stocked.filter(item => item.stock <= item.threshold);

  addHeader(
    doc,
    clinicName,
    'Inventory & Services',
    `${items.length} item(s) · ${lowStock.length} at or below reorder threshold · Stock value ${currency(stockValue)}`
  );

  autoTable(doc, {
    ...tableTheme,
    startY: 104,
    head: [['Code', 'Item / Service', 'Category', 'Stock', 'Buying', 'Selling', 'Reorder At']],
    body: items.map(item => [
      item.itemCode,
      item.itemName,
      item.category,
      isStockedCategory(item.category) ? String(item.stock) : '-',
      isStockedCategory(item.category) ? currency(item.buyingPrice) : '-',
      currency(item.sellingPrice),
      isStockedCategory(item.category) ? String(item.threshold) : '-'
    ]),
    didParseCell: data => {
      if (data.section === 'body' && data.column.index === 3) {
        const item = items[data.row.index];
        if (item && isStockedCategory(item.category) && item.stock <= item.threshold) {
          data.cell.styles.textColor = [185, 28, 28];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    }
  });

  const finalY = doc.lastAutoTable?.finalY ?? 120;
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  let cursor = finalY + 20;
  if (cursor + 14 > doc.internal.pageSize.getHeight() - tableTheme.margin.bottom) {
    doc.addPage();
    cursor = 50;
  }
  doc.text(`Inventory cost value: ${currency(stockValue)}`, 40, cursor);
  doc.text(`Retail value: ${currency(retailValue)}`, 40, cursor + 14);
  if (lowStock.length) {
    doc.setTextColor(185, 28, 28);
    writeWrappedText(doc, `Reorder needed: ${lowStock.map(item => `${item.itemName} (${item.stock})`).join(', ')}`, cursor + 32, 12);
  }

  addFooters(doc);
  doc.save(`inventory-${new Date().toISOString().slice(0, 10)}.pdf`);
};

export const exportPatientsPdf = async ({
  clinicName,
  patients,
  consultations,
  patientsLimited = false,
  consultationsLimited = false,
  patientNames = patientsLimited ? null : indexPatientNames(patients),
}: {
  clinicName: string;
  patients: PatientRecord[];
  consultations: Consultation[];
  patientsLimited?: boolean;
  consultationsLimited?: boolean;
  patientNames?: ReadonlyMap<string, string | null> | null;
}) => {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);

  const doc = new jsPDF({ unit: 'pt', format: 'a4' }) as PdfDoc;
  const balances = summarizeBalances(patients.map(patientBalanceRow));
  const active = patients.filter(patient => patient.status !== 'Discharged');

  addHeader(
    doc,
    clinicName,
    'Admission & Medical Records',
    `${patients.length} patient record(s) · ${active.length} active · ${consultations.length} consultation(s)`
  );

  doc.text(patientsLimited ? 'Balances for loaded patient records only' : 'Balances for included patient records', 40, 105);
  doc.text(`Current ledger debt: ${formatCloseMinor(balances.ledgerMinor)}`, 40, 117);
  doc.text(`Unverified legacy amount: ${formatCloseMinor(balances.unverifiedMinor)} (${balances.unverifiedCount})`, 40, 129);
  doc.text(`Patients with unknown balances: ${balances.unknownCount}`, 40, 141);
  autoTable(doc, {
    ...tableTheme,
    startY: 154,
    head: [['ID', 'Patient', 'Species / Breed', 'Owner', 'Contact', 'Status', 'Balance']],
    body: patients.map(patient => [
      patient.id,
      patient.name,
      `${text(patient.species)} / ${text(patient.breed)}`,
      patient.ownerName,
      patient.ownerContact,
      patient.status,
      patientBalanceDisplay(patient).text
    ])
  });

  doc.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Patient charts', 40, 46);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated ${stamp()}`, doc.internal.pageSize.getWidth() - 40, 46, { align: 'right' });
  let cursor = 66;
  if (consultationsLimited) {
    doc.text('Consultation history includes loaded records only.', 40, cursor - 5);
    cursor += 12;
  }
  if (!patientNames && consultations.some(consultation => !consultation.patientId)) {
    doc.text('Unlinked legacy visits were omitted because the patient list is incomplete.', 40, cursor - 5);
    cursor += 12;
  }

  patients.forEach(patient => {
    let uncertain = false;
    const patientConsultations = consultations.filter(consultation => {
      const attribution = consultationAttribution(consultation, patient, patientNames ?? undefined);
      if (attribution === 'uncertain') uncertain = true;
      return attribution === 'linked' || attribution === 'legacy';
    });

    if (cursor > 680) {
      doc.addPage();
      cursor = 50;
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(40, cursor, doc.internal.pageSize.getWidth() - 40, cursor);
    cursor += 16;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`${patient.name} · ${patient.id}`, 40, cursor);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(patient.status, doc.internal.pageSize.getWidth() - 40, cursor, { align: 'right' });
    cursor += 14;

    const details = [
      `Owner: ${patient.ownerName} · ${patient.ownerContact}${patient.ownerEmail ? ` · ${patient.ownerEmail}` : ''}`,
      `Signalment: ${text(patient.species)} · ${text(patient.breed)} · ${patient.gender} · ${patient.weight} kg`,
      `Admission: ${patient.admissionTypes?.join(', ') || '-'} · Reason: ${text(patient.reason)}`,
      patientBalanceDisplay(patient).text
    ];

    if (patient.notes) details.push(`Notes: ${patient.notes}`);
    if (uncertain) details.push('Unverified legacy visits are excluded from this chart.');
    if (patient.labResults?.length) {
      details.push(
        `Labs: ${patient.labResults
          .map(lab => `${lab.testName} (${lab.date})${lab.findings ? `: ${lab.findings}` : ''}`)
          .join(' | ')}`
      );
    }

    doc.setTextColor(51, 65, 85);
    details.forEach(detail => {
      cursor = writeWrappedText(doc, detail, cursor, 10) + 3;
    });

    if (patientConsultations.length) {
      autoTable(doc, {
        ...tableTheme,
        startY: cursor + 4,
        head: [['Consultation', 'Date', 'Type', 'Status', 'Notes']],
        body: patientConsultations.map(consultation => [
          consultation.id,
          consultation.date,
          consultation.type,
          consultation.status,
          consultation.notes
        ])
      });
      cursor = (doc.lastAutoTable?.finalY ?? cursor) + 18;
    } else {
      cursor += 6;
    }
  });

  addFooters(doc);
  doc.save(`patient-records-${new Date().toISOString().slice(0, 10)}.pdf`);
};
