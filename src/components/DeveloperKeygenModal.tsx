import React, { useState, useRef } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  X,
  Sparkles,
  Users,
  Wallet,
  Search,
  MessageCircle,
  Download,
  Upload,
  Trash2,
  UserPlus,
  Clock,
} from 'lucide-react';
import {
  getDeviceId,
  normalizeDeviceId,
  generateActivationCode,
  verifyDeveloperPin,
  activateProWithCode,
} from '../services/licenseService';
import {
  SalesLedgerEntry,
  loadSalesLedger,
  addSalesLedgerEntry,
  deleteSalesLedgerEntry,
  calculateSalesStats,
  filterSalesLedger,
  formatLedgerTimestamp,
  formatSalesLedgerWhatsAppReport,
  exportSalesLedgerJson,
  parseAndMergeSalesLedgerImport,
} from '../services/salesLedgerService';

interface DeveloperKeygenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onActivatedThisDevice: () => void;
  lang: 'ar' | 'en';
}

export const DeveloperKeygenModal: React.FC<DeveloperKeygenModalProps> = ({
  isOpen,
  onClose,
  onActivatedThisDevice,
  lang,
}) => {
  const isAr = lang === 'ar';
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);

  const [customerDeviceId, setCustomerDeviceId] = useState<string>(() => getDeviceId());
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const [selfActivatedToast, setSelfActivatedToast] = useState<boolean>(false);

  const [ledgerEntries, setLedgerEntries] = useState<SalesLedgerEntry[]>(() => loadSalesLedger());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [ledgerNotice, setLedgerNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const cleanTargetId = normalizeDeviceId(customerDeviceId);
  const generatedCode = cleanTargetId.length === 6 ? generateActivationCode(cleanTargetId) : '';
  const stats = calculateSalesStats(ledgerEntries);
  const filteredEntries = filterSalesLedger(ledgerEntries, searchQuery);

  const showNotice = (text: string, isError = false) => {
    setLedgerNotice({ text, isError });
    window.setTimeout(() => {
      setLedgerNotice((prev) => (prev?.text === text ? null : prev));
    }, 3000);
  };

  const handleClose = () => {
    setPinInput('');
    setPinError(false);
    setIsUnlocked(false);
    setLedgerNotice(null);
    onClose();
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyDeveloperPin(pinInput)) {
      setIsUnlocked(true);
      setPinError(false);
      setLedgerEntries(loadSalesLedger());
    } else {
      setPinError(true);
    }
  };

  const handleCopyGenerated = () => {
    if (!generatedCode) return;
    navigator.clipboard?.writeText(generatedCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyRowCode = (entry: SalesLedgerEntry) => {
    navigator.clipboard?.writeText(entry.activationCode).catch(() => {});
    setCopiedRowId(entry.id);
    setTimeout(() => setCopiedRowId((prev) => (prev === entry.id ? null : prev)), 1500);
  };

  const handleGenerateAndSaveSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (cleanTargetId.length !== 6) {
      showNotice(
        isAr ? 'أدخل معرف الجهاز (6 خانات) أولاً' : 'Enter 6-character Device ID first',
        true
      );
      return;
    }

    const added = addSalesLedgerEntry({
      customerName: customerNameInput,
      deviceId: cleanTargetId,
      amount: amountInput,
    });
    if (!added) return;

    setLedgerEntries(added.entries);
    navigator.clipboard?.writeText(added.entry.activationCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);

    setCustomerNameInput('');
    setAmountInput('');
    showNotice(
      isAr
        ? `تم توليد الكود (${added.entry.activationCode}) وحفظ الدفع في السجل!`
        : `Code (${added.entry.activationCode}) generated & saved to ledger!`
    );
  };

  const handleDeleteRow = (id: string) => {
    const next = deleteSalesLedgerEntry(id);
    setLedgerEntries(next);
    showNotice(isAr ? 'تم حذف السجل من القائمة' : 'Entry removed from ledger');
  };

  const handleCopyWhatsAppReport = () => {
    const report = formatSalesLedgerWhatsAppReport(ledgerEntries, isAr);
    navigator.clipboard?.writeText(report).catch(() => {});
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
    showNotice(
      isAr ? 'تم نسخ تقرير المبيعات جاهزاً للواتساب' : 'WhatsApp sales report copied to clipboard'
    );
  };

  const handleExportJson = () => {
    try {
      const json = exportSalesLedgerJson(ledgerEntries);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `korg-sales-ledger-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice(
        isAr
          ? `تم تصدير النسخة الاحتياطية (${ledgerEntries.length} سجل)`
          : `Exported JSON backup (${ledgerEntries.length} records)`
      );
    } catch {
      showNotice(isAr ? 'تعذر تصدير النسخة الاحتياطية' : 'Failed to export JSON backup', true);
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = parseAndMergeSalesLedgerImport(text, ledgerEntries, 'merge');
      setLedgerEntries(res.entries);
      showNotice(
        isAr
          ? `تم استيراد ودمج ${res.importedCount} سجل بنجاح (الإجمالي: ${res.entries.length})`
          : `Imported & merged ${res.importedCount} entries (Total: ${res.entries.length})`
      );
    } catch {
      showNotice(
        isAr ? 'ملف JSON غير صالح أو تالف' : 'Invalid or corrupted JSON backup file',
        true
      );
    }
  };

  const handleActivateCurrentDevice = () => {
    const localId = getDeviceId();
    const localCode = generateActivationCode(localId);
    const res = activateProWithCode(localCode);
    if (res.ok) {
      setSelfActivatedToast(true);
      onActivatedThisDevice();
      setTimeout(() => setSelfActivatedToast(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#000000]/90 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div
        className={`bg-[#09090D] rounded-2xl w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.92)] overflow-hidden flex flex-col max-h-[92vh] ${
          isUnlocked ? 'max-w-2xl' : 'max-w-md'
        }`}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#050507] shadow-[0_6px_16px_rgba(0,0,0,0.5)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#38BDF8]" />
            <div>
              <h3 className="text-sm font-black text-white">
                {isAr ? 'لوحة المطور السرية · Wael Chetoui' : 'Developer Keygen · Wael Chetoui'}
              </h3>
              <p className="text-[10px] text-[#BAE6FD]/85">
                {isAr
                  ? 'توليد أكواد التفعيل وإدارة سجل المبيعات بدون إنترنت'
                  : 'Offline Activation Code Generator & Sales Ledger'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 text-xs overflow-y-auto">
          {!isUnlocked ? (
            <form onSubmit={handlePinSubmit} className="space-y-3">
              <label className="block font-bold text-neutral-200">
                {isAr ? 'أدخل الرقم السري للمطور:' : 'Enter Developer PIN:'}
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  autoFocus
                  value={pinInput}
                  onChange={(e) => {
                    setPinInput(e.target.value);
                    if (pinError) setPinError(false);
                  }}
                  placeholder="•••••"
                  className="flex-1 bg-[#050507] text-cyan-300 font-mono text-center text-lg tracking-[0.4em] shadow-[inset_0_2px_8px_rgba(0,0,0,0.88)] rounded-xl px-3 py-2.5 focus:outline-none focus:ring-1 focus:ring-cyan-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-neutral-950 font-black text-xs transition-all active:scale-95"
                >
                  {isAr ? 'دخول' : 'Open'}
                </button>
              </div>
              {pinError && (
                <div className="text-[11px] font-bold text-rose-400 bg-rose-950/40 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)] rounded-lg px-3 py-2">
                  {isAr ? 'الرقم السري غير صحيح.' : 'Incorrect developer PIN.'}
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              {/* Hidden JSON Backup File Input */}
              <input
                ref={jsonImportRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportJson}
                className="sr-only"
              />

              {/* Generator + Customer Payment Form */}
              <form
                onSubmit={handleGenerateAndSaveSale}
                className="bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_8px_20px_rgba(0,0,0,0.6)] rounded-xl p-3.5 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Device ID (6 chars) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <label className="font-bold text-neutral-200 text-[11px]">
                        {isAr ? 'معرف الجهاز (Device ID):' : 'Device ID (6 chars):'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setCustomerDeviceId(getDeviceId())}
                        className="text-[10px] text-[#BAE6FD] hover:text-white underline shrink-0"
                      >
                        {isAr ? 'جهازي' : 'This ID'}
                      </button>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      maxLength={6}
                      value={customerDeviceId}
                      onChange={(e) => setCustomerDeviceId(normalizeDeviceId(e.target.value))}
                      placeholder="A7K9P2"
                      className="w-full bg-[#0B0B0E] text-white font-mono font-black text-sm tracking-[0.22em] text-center shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-[#38BDF8] uppercase"
                    />
                  </div>

                  {/* Optional Customer Name / Phone */}
                  <div className="space-y-1">
                    <label className="font-bold text-neutral-200 text-[11px] block">
                      {isAr ? 'اسم الزبون / الهاتف (اختياري):' : 'Customer Name / Phone (Opt):'}
                    </label>
                    <input
                      type="text"
                      value={customerNameInput}
                      onChange={(e) => setCustomerNameInput(e.target.value)}
                      placeholder={isAr ? 'مثال: أحمد 216...' : 'e.g. Ahmed / +216...'}
                      className="w-full bg-[#0B0B0E] text-white font-bold text-xs shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                    />
                  </div>

                  {/* Optional Paid Amount */}
                  <div className="space-y-1">
                    <label className="font-bold text-neutral-200 text-[11px] block">
                      {isAr ? 'المبلغ المدفوع (اختياري):' : 'Paid Amount (Opt):'}
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      dir="ltr"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-[#0B0B0E] text-emerald-300 font-mono font-bold text-sm text-center shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                  </div>
                </div>

                {/* Live Generated Code Preview + Generate & Save Payment Button */}
                <div className="bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_6px_18px_rgba(0,0,0,0.65)] rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span className="flex items-center gap-1 font-bold text-[#BAE6FD]">
                      <KeyRound className="w-3.5 h-3.5 text-[#38BDF8]" />
                      <span>{isAr ? 'كود التفعيل المُولّد:' : 'Generated Activation Code:'}</span>
                    </span>
                    <span className="font-mono">{cleanTargetId.length}/6</span>
                  </div>

                  {generatedCode ? (
                    <div className="flex items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.88)] rounded-lg px-3 py-2">
                      <code
                        dir="ltr"
                        className="text-base sm:text-lg font-mono font-black tracking-[0.2em] text-[#BAE6FD] select-all"
                      >
                        {generatedCode}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyGenerated}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hardware-keycap-gold text-[#0B0D12] text-[11px] font-black transition-colors shrink-0"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>{isAr ? 'نُسخ' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{isAr ? 'نسخ الكود' : 'Copy'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="text-center py-2 text-neutral-500 font-mono bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-lg">
                      {isAr ? 'أدخل 6 أحرف/أرقام لمعرف الجهاز' : 'Enter 6-character Device ID'}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="submit"
                      disabled={cleanTargetId.length !== 6}
                      className="flex-1 min-w-[200px] py-2.5 px-4 rounded-xl hardware-keycap-gold disabled:opacity-45 text-[#0B0D12] font-black text-xs flex items-center justify-center gap-1.5 shadow-lg transition-all active:scale-[0.98]"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>
                        {isAr ? 'توليد الكود وحفظ الدفع' : 'Generate Code & Save Payment'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleActivateCurrentDevice}
                      className="py-2.5 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 shadow-[inset_0_1px_0_rgba(16,185,129,0.22),0_2px_8px_rgba(0,0,0,0.5)] text-emerald-300 font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {isAr ? 'تفعيل هذا الجهاز فوراً' : 'Activate This Device'}
                      </span>
                    </button>
                  </div>

                  {selfActivatedToast && (
                    <div className="text-center text-emerald-300 font-bold text-[11px]">
                      {isAr ? 'تم تفعيل هذا الجهاز بنجاح!' : 'This device is now PRO!'}
                    </div>
                  )}
                </div>
              </form>

              {ledgerNotice && (
                <div
                  className={`px-3 py-2 rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_12px_rgba(0,0,0,0.6)] text-[11px] font-bold flex items-center gap-2 ${
                    ledgerNotice.isError
                      ? 'bg-rose-950/60 text-rose-200'
                      : 'bg-emerald-950/60 text-emerald-200'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{ledgerNotice.text}</span>
                </div>
              )}

              {/* Sales Ledger Section */}
              <div className="bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_8px_20px_rgba(0,0,0,0.6)] rounded-xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                  <h4 className="font-black text-[#BAE6FD] text-xs sm:text-sm flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-[#38BDF8]" />
                    <span>{isAr ? 'سجل المبيعات والزبائن (Sales Ledger)' : 'Sales & Customers Ledger'}</span>
                  </h4>
                  <span className="text-[10px] font-mono text-neutral-400">
                    {isAr ? 'محفوظ تلقائياً بدون إنترنت' : 'Offline Auto-Saved'}
                  </span>
                </div>

                {/* Automatic Stats Summary Card */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(56,189,248,0.12),0_4px_12px_rgba(0,0,0,0.6)] rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-bold text-neutral-400">
                        {isAr ? 'عدد الزبائن الكلي' : 'Total Customers'}
                      </div>
                      <div className="text-lg font-mono font-black text-cyan-300 mt-0.5">
                        {stats.totalCustomers}
                      </div>
                    </div>
                    <Users className="w-6 h-6 text-cyan-400/75 shrink-0" />
                  </div>

                  <div className="bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(16,185,129,0.12),0_4px_12px_rgba(0,0,0,0.6)] rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-bold text-neutral-400">
                        {isAr ? 'مجموع الأرباح الإجمالي' : 'Total Revenue'}
                      </div>
                      <div dir="ltr" className="text-lg font-mono font-black text-emerald-300 mt-0.5">
                        {stats.totalRevenue}
                      </div>
                    </div>
                    <Wallet className="w-6 h-6 text-emerald-400/75 shrink-0" />
                  </div>
                </div>

                {/* Quick Search + Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        isAr ? 'بحث سريع بالاسم أو Device ID...' : 'Search by Name or Device ID...'
                      }
                      className="w-full bg-[#09090d] text-white text-xs shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl ps-8 pe-7 py-2 focus:outline-none focus:ring-1 focus:ring-cyan-400"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute top-1/2 -translate-y-1/2 end-2 text-neutral-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyWhatsAppReport}
                    className="px-2.5 py-2 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/40 shadow-[inset_0_1px_0_rgba(16,185,129,0.25),0_2px_8px_rgba(0,0,0,0.5)] text-emerald-200 font-bold text-[11px] flex items-center gap-1 transition-colors"
                  >
                    {copiedReport ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                        <span>{isAr ? 'نُسخ التقرير' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>{isAr ? 'نسخ التقرير لواتساب' : 'Copy WhatsApp Report'}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="px-2.5 py-2 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 shadow-[inset_0_1px_0_rgba(56,189,248,0.22),0_2px_8px_rgba(0,0,0,0.5)] text-[#BAE6FD] font-bold text-[11px] flex items-center gap-1 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تصدير JSON' : 'Export JSON'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => jsonImportRef.current?.click()}
                    className="px-2.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 shadow-[inset_0_1px_0_rgba(34,211,238,0.22),0_2px_8px_rgba(0,0,0,0.5)] text-cyan-200 font-bold text-[11px] flex items-center gap-1 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isAr ? 'استيراد JSON' : 'Import JSON'}</span>
                  </button>
                </div>

                {/* Ledger Entries List */}
                {filteredEntries.length > 0 ? (
                  <div className="space-y-2 max-h-60 overflow-y-auto pe-0.5">
                    {filteredEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="bg-[#0B0B0E] hover:bg-[#101218] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_4px_12px_rgba(0,0,0,0.55)] rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-white text-xs truncate">
                              {entry.customerName || (isAr ? 'زبون بدون اسم' : 'Unnamed Customer')}
                            </span>
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 rounded bg-[#050507] font-mono font-bold text-[10px] text-cyan-300"
                            >
                              ID: {entry.deviceId}
                            </span>
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 rounded bg-emerald-950/60 font-mono font-black text-[10px] text-emerald-300"
                            >
                              +{entry.amount}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 text-[10px] text-neutral-400">
                            <code
                              dir="ltr"
                              className="font-mono font-bold text-[#BAE6FD] bg-[#38BDF8]/10 px-1.5 py-0.5 rounded"
                            >
                              {entry.activationCode}
                            </code>
                            <span className="flex items-center gap-1 font-mono">
                              <Clock className="w-3 h-3 text-neutral-500" />
                              <span>{formatLedgerTimestamp(entry.createdAt, isAr)}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopyRowCode(entry)}
                            title={isAr ? 'نسخ كود التفعيل' : 'Copy Code'}
                            className="px-2 py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] text-[10px] font-bold flex items-center gap-1"
                          >
                            {copiedRowId === entry.id ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedRowId === entry.id ? (isAr ? 'نُسخ' : 'OK') : isAr ? 'الكود' : 'Code'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteRow(entry.id)}
                            title={isAr ? 'حذف من السجل' : 'Delete Entry'}
                            className="p-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/70 text-rose-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-4 px-3 rounded-xl bg-[#0B0B0E] text-neutral-500 text-[11px]">
                    {searchQuery
                      ? isAr
                        ? 'لا توجد نتائج مطابقة للبحث.'
                        : 'No matching customers found.'
                      : isAr
                      ? 'لا توجد مبيعات مسجلة بعد — أدخل معرف الجهاز واضغط "توليد الكود وحفظ الدفع".'
                      : 'No sales recorded yet — enter Device ID and click "Generate Code & Save Payment".'}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
