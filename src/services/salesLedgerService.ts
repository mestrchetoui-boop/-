import { generateActivationCode, normalizeDeviceId } from './licenseService';

export const SALES_LEDGER_STORAGE_KEY = 'korg_admin_sales_ledger_v1';

export interface SalesLedgerEntry {
  id: string;
  customerName: string;
  deviceId: string;
  activationCode: string;
  amount: number;
  createdAt: string;
}

export interface SalesLedgerStats {
  totalCustomers: number;
  totalRevenue: number;
}

function sanitizeAmount(raw: number | string | undefined): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.').trim());
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Number(parsed.toFixed(2));
}

export function loadSalesLedger(): SalesLedgerEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SALES_LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SalesLedgerEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const cleanId = normalizeDeviceId(String((item as Partial<SalesLedgerEntry>).deviceId || ''));
      if (cleanId.length !== 6) continue;
      const expectedCode = generateActivationCode(cleanId);
      const rawCode = String((item as Partial<SalesLedgerEntry>).activationCode || '').trim();
      const createdAt =
        typeof (item as Partial<SalesLedgerEntry>).createdAt === 'string' &&
        !Number.isNaN(Date.parse((item as Partial<SalesLedgerEntry>).createdAt!))
          ? (item as Partial<SalesLedgerEntry>).createdAt!
          : new Date().toISOString();
      valid.push({
        id:
          typeof (item as Partial<SalesLedgerEntry>).id === 'string' &&
          (item as Partial<SalesLedgerEntry>).id!.trim()
            ? (item as Partial<SalesLedgerEntry>).id!.trim()
            : `sale_${cleanId}_${Date.parse(createdAt)}`,
        customerName: String((item as Partial<SalesLedgerEntry>).customerName || '').trim(),
        deviceId: cleanId,
        activationCode: rawCode || expectedCode,
        amount: sanitizeAmount((item as Partial<SalesLedgerEntry>).amount),
        createdAt,
      });
    }
    valid.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return valid;
  } catch {
    return [];
  }
}

export function saveSalesLedger(entries: SalesLedgerEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SALES_LEDGER_STORAGE_KEY, JSON.stringify(entries));
  } catch {}
}

export function addSalesLedgerEntry(input: {
  customerName?: string;
  deviceId: string;
  amount?: number | string;
  createdAt?: string;
}): { entry: SalesLedgerEntry; entries: SalesLedgerEntry[] } | null {
  const cleanId = normalizeDeviceId(input.deviceId);
  if (cleanId.length !== 6) return null;

  const activationCode = generateActivationCode(cleanId);
  const createdAt =
    input.createdAt && !Number.isNaN(Date.parse(input.createdAt))
      ? input.createdAt
      : new Date().toISOString();

  const entry: SalesLedgerEntry = {
    id: `sale_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    customerName: String(input.customerName || '').trim(),
    deviceId: cleanId,
    activationCode,
    amount: sanitizeAmount(input.amount),
    createdAt,
  };

  const current = loadSalesLedger();
  const next = [entry, ...current];
  saveSalesLedger(next);
  return { entry, entries: next };
}

export function deleteSalesLedgerEntry(id: string): SalesLedgerEntry[] {
  const current = loadSalesLedger();
  const next = current.filter((item) => item.id !== id);
  saveSalesLedger(next);
  return next;
}

export function calculateSalesStats(entries: SalesLedgerEntry[]): SalesLedgerStats {
  const totalCustomers = entries.length;
  const sum = entries.reduce(
    (acc, item) => acc + (Number.isFinite(item.amount) ? item.amount : 0),
    0
  );
  return {
    totalCustomers,
    totalRevenue: Number(sum.toFixed(2)),
  };
}

export function filterSalesLedger(entries: SalesLedgerEntry[], query: string): SalesLedgerEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((item) => {
    const nameMatch = item.customerName.toLowerCase().includes(q);
    const idMatch = item.deviceId.toLowerCase().includes(q);
    const codeMatch = item.activationCode.toLowerCase().includes(q);
    return nameMatch || idMatch || codeMatch;
  });
}

export function formatLedgerTimestamp(iso: string, isAr: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString(isAr ? 'ar-TN' : 'en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatSalesLedgerWhatsAppReport(
  entries: SalesLedgerEntry[],
  isAr: boolean
): string {
  const stats = calculateSalesStats(entries);
  const header = isAr
    ? [
        '📊 *تقرير سجل المبيعات والزبائن - KORG Oriental PRO*',
        `👥 عدد الزبائن الكلي: ${stats.totalCustomers}`,
        `💰 مجموع الأرباح الإجمالي: ${stats.totalRevenue}`,
        '--------------------------------',
      ]
    : [
        '📊 *Sales & Customers Ledger - KORG Oriental PRO*',
        `👥 Total Customers: ${stats.totalCustomers}`,
        `💰 Total Revenue: ${stats.totalRevenue}`,
        '--------------------------------',
      ];

  if (entries.length === 0) {
    return [...header, isAr ? 'لا توجد عمليات بيع مسجلة بعد.' : 'No recorded sales yet.'].join('\n');
  }

  const lines = entries.map((item, idx) => {
    const label = item.customerName || (isAr ? 'زبون بدون اسم' : 'Unnamed Customer');
    const dt = formatLedgerTimestamp(item.createdAt, isAr);
    return `${idx + 1}. ${label} | ID: ${item.deviceId} | Code: ${item.activationCode} | ${item.amount} | ${dt}`;
  });

  return [...header, ...lines].join('\n');
}

export function exportSalesLedgerJson(entries: SalesLedgerEntry[]): string {
  const stats = calculateSalesStats(entries);
  return JSON.stringify(
    {
      app: 'KORG Oriental PRO',
      type: 'sales_ledger_backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      totalCustomers: stats.totalCustomers,
      totalRevenue: stats.totalRevenue,
      entries,
    },
    null,
    2
  );
}

export function parseAndMergeSalesLedgerImport(
  jsonText: string,
  existing: SalesLedgerEntry[],
  mode: 'merge' | 'replace' = 'merge'
): { entries: SalesLedgerEntry[]; importedCount: number } {
  const parsed = JSON.parse(jsonText) as
    | { entries?: unknown[] }
    | unknown[];
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)
    ? parsed.entries
    : null;

  if (!rawList) {
    throw new Error('INVALID_LEDGER_FORMAT');
  }

  const normalizedIncoming: SalesLedgerEntry[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Partial<SalesLedgerEntry>;
    const cleanId = normalizeDeviceId(String(rec.deviceId || ''));
    if (cleanId.length !== 6) continue;

    const createdAt =
      typeof rec.createdAt === 'string' && !Number.isNaN(Date.parse(rec.createdAt))
        ? rec.createdAt
        : new Date().toISOString();

    const code =
      typeof rec.activationCode === 'string' && rec.activationCode.trim()
        ? rec.activationCode.trim().toUpperCase()
        : generateActivationCode(cleanId);

    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : `sale_${cleanId}_${Date.parse(createdAt)}`;

    normalizedIncoming.push({
      id,
      customerName: String(rec.customerName || '').trim(),
      deviceId: cleanId,
      activationCode: code,
      amount: sanitizeAmount(rec.amount),
      createdAt,
    });
  }

  let merged: SalesLedgerEntry[];
  let importedCount = 0;

  if (mode === 'replace') {
    merged = normalizedIncoming;
    importedCount = normalizedIncoming.length;
  } else {
    const byId = new Map<string, SalesLedgerEntry>();
    for (const item of existing) {
      byId.set(item.id, item);
    }
    const existingKeys = new Set(
      existing.map((e) => `${e.deviceId}::${e.createdAt}::${e.amount}`)
    );
    for (const item of normalizedIncoming) {
      const sig = `${item.deviceId}::${item.createdAt}::${item.amount}`;
      if (!byId.has(item.id) && !existingKeys.has(sig)) {
        byId.set(item.id, item);
        existingKeys.add(sig);
        importedCount++;
      }
    }
    merged = Array.from(byId.values());
  }

  merged.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  saveSalesLedger(merged);
  return { entries: merged, importedCount };
}
