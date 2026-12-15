/**
 * BESTO — Qarz daftari (nasiya)
 * Mijozlarning qarzlarini yozish, to'lov qo'shish va Telegram orqali eslatma yuborish.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  HandCoins,
  Plus,
  RefreshCw,
  Phone,
  Send,
  Copy,
  Check,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Debt } from '../types/debts';
import {
  getDebts,
  saveDebt,
  recordDebtPayment,
  deleteDebt,
  debtRemaining,
  isDebtPaid,
  isDebtOverdue,
  calculateDebtStats,
  buildDebtReminderText,
  buildTelegramShareUrl,
} from '../services/debtService';

function formatSom(value: number): string {
  return Math.round(value || 0).toLocaleString('uz-UZ').replace(/,/g, ' ');
}

function parseAmount(raw: string): number {
  const clean = (raw || '').replace(/\s/g, '').replace(/,/g, '.');
  const n = Number(clean);
  return Number.isFinite(n) ? n : 0;
}

function formatDateLabel(dateKey: string): string {
  const parts = (dateKey || '').split('-');
  if (parts.length !== 3) return dateKey || '';
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export const DebtsModule: React.FC = () => {
  const { user } = useAuth();
  const uid = user?.uid || '';

  const [debts, setDebts] = useState<Debt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add form
  const [showForm, setShowForm] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Actions per debt
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const flashError = (text: string) => {
    setError(text);
    setNotice(null);
    setTimeout(() => setError(null), 4000);
  };
  const flashNotice = (text: string) => {
    setNotice(text);
    setError(null);
    setTimeout(() => setNotice(null), 3000);
  };

  const loadDebts = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    try {
      const data = await getDebts(uid);
      setDebts(data);
    } catch {
      flashError("Qarzlarni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    loadDebts();
  }, [loadDebts]);

  const stats = calculateDebtStats(debts);

  const sortedDebts = [...debts].sort((a, b) => {
    const aPaid = isDebtPaid(a) ? 1 : 0;
    const bPaid = isDebtPaid(b) ? 1 : 0;
    if (aPaid !== bPaid) return aPaid - bPaid;
    const aOver = isDebtOverdue(a) ? 0 : 1;
    const bOver = isDebtOverdue(b) ? 0 : 1;
    if (aOver !== bOver) return aOver - bOver;
    return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
  });

  const resetForm = () => {
    setCustomerName('');
    setPhone('');
    setAmount('');
    setPaidAmount('');
    setDueDate('');
    setNote('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || saving) return;
    setSaving(true);
    try {
      await saveDebt(uid, {
        customerName,
        phone,
        amount: parseAmount(amount),
        paidAmount: paidAmount ? parseAmount(paidAmount) : 0,
        dueDate,
        note,
      });
      resetForm();
      setShowForm(false);
      await loadDebts();
      flashNotice("Qarz daftarga qo'shildi");
    } catch (err: any) {
      flashError(err?.message || "Qarzni saqlab bo'lmadi");
    } finally {
      setSaving(false);
    }
  };

  const handlePayment = async (debt: Debt) => {
    if (!uid) return;
    const add = parseAmount(payAmount);
    if (add <= 0) {
      flashError("To'lov summasini kiriting");
      return;
    }
    try {
      const updated = await recordDebtPayment(uid, debt, add);
      setDebts((prev) => prev.map((d) => (d.id === debt.id ? updated : d)));
      setPayingId(null);
      setPayAmount('');
      flashNotice(
        isDebtPaid(updated)
          ? `"${updated.customerName}" qarzini to'liq to'ladi`
          : `To'lov qabul qilindi: ${formatSom(add)} so'm`
      );
    } catch (err: any) {
      flashError(err?.message || "To'lovni saqlab bo'lmadi");
    }
  };

  const handleDelete = async (debt: Debt) => {
    if (!uid) return;
    try {
      await deleteDebt(uid, debt.id);
      setDebts((prev) => prev.filter((d) => d.id !== debt.id));
      setConfirmDeleteId(null);
      flashNotice("Qarz o'chirildi");
    } catch {
      flashError("Qarzni o'chirib bo'lmadi");
    }
  };

  const handleCopyReminder = async (debt: Debt) => {
    const text = buildDebtReminderText(debt);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(debt.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      flashError("Nusxalab bo'lmadi");
    }
  };

  const handleTelegramReminder = (debt: Debt) => {
    const text = buildDebtReminderText(debt);
    window.open(buildTelegramShareUrl(text), '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-4 sm:space-y-5 max-w-7xl mx-auto pb-12 font-sans">
      {/* Header */}
      <div className="bg-white border border-[#E0ECE8] rounded-2xl p-4 sm:p-6 shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#D7F0E5] text-[#173B35] flex items-center justify-center shrink-0">
            <HandCoins className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-black text-[#112521]">Qarz daftari</h1>
            <p className="text-xs text-[#52796F] mt-0.5">
              Kim qancha qarzdor — yozib qo‘ying va Telegram orqali eslatma yuboring
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadDebts}
            title="Yangilash"
            aria-label="Yangilash"
            className="p-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] hover:bg-[#D7F0E5]/40 text-[#173B35] transition-all btn-tactile cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#173B35] hover:bg-[#112521] text-white text-xs font-bold transition-all btn-tactile cursor-pointer min-h-[40px]"
          >
            {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showForm ? 'Bekor qilish' : "Qarz qo'shish"}</span>
          </button>
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white border border-[#E0ECE8] rounded-2xl p-3 sm:p-4 shadow-subtle">
          <span className="text-[11px] sm:text-xs font-semibold text-[#52796F]">Qolgan qarz</span>
          <div className="text-lg sm:text-2xl font-black font-mono text-[#112521] mt-1 tabular-nums break-words">
            {formatSom(stats.totalRemaining)} <span className="text-[10px] sm:text-xs font-sans font-medium text-[#52796F]">so'm</span>
          </div>
        </div>
        <div className="bg-white border border-[#E0ECE8] rounded-2xl p-3 sm:p-4 shadow-subtle">
          <span className="text-[11px] sm:text-xs font-semibold text-[#52796F]">Qarzdorlar</span>
          <div className="text-lg sm:text-2xl font-black font-mono text-[#112521] mt-1 tabular-nums">
            {stats.activeCount} <span className="text-[10px] sm:text-xs font-sans font-medium text-[#52796F]">ta mijoz</span>
          </div>
        </div>
        <div className="bg-white border border-[#E0ECE8] rounded-2xl p-3 sm:p-4 shadow-subtle">
          <span className="text-[11px] sm:text-xs font-semibold text-[#52796F]">Muddati o'tgan</span>
          <div className={`text-lg sm:text-2xl font-black font-mono mt-1 tabular-nums ${stats.overdueCount > 0 ? 'text-rose-700' : 'text-[#112521]'}`}>
            {stats.overdueCount} <span className="text-[10px] sm:text-xs font-sans font-medium text-[#52796F]">ta</span>
          </div>
        </div>
        <div className="bg-white border border-[#E0ECE8] rounded-2xl p-3 sm:p-4 shadow-subtle">
          <span className="text-[11px] sm:text-xs font-semibold text-[#52796F]">To'langan</span>
          <div className="text-lg sm:text-2xl font-black font-mono text-emerald-800 mt-1 tabular-nums break-words">
            {formatSom(stats.totalPaid)} <span className="text-[10px] sm:text-xs font-sans font-medium text-[#52796F]">so'm</span>
          </div>
        </div>
      </div>

      {/* Add form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-[#E0ECE8] rounded-2xl p-4 sm:p-5 shadow-subtle space-y-3"
        >
          <h2 className="text-sm font-bold text-[#112521]">Yangi qarz</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Mijoz ismi *</label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Masalan: Ali aka"
                required
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Telefon</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+998 90 123 45 67"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Qarz summasi (so'm) *</label>
              <input
                type="text"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="500000"
                required
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm font-mono text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Oldindan to'lagani (so'm)</label>
              <input
                type="text"
                inputMode="numeric"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm font-mono text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Qaytarish sanasi</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52796F] mb-1">Izoh</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Nima olgani yoki kelishuv"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] bg-[#F6F8F7] text-sm text-[#112521] focus:outline-none focus:border-[#173B35]"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#173B35] hover:bg-[#112521] text-white text-xs font-bold transition-all btn-tactile cursor-pointer disabled:opacity-50 min-h-[40px]"
          >
            {saving ? 'Saqlanmoqda...' : 'Daftarga saqlash'}
          </button>
        </form>
      )}

      {/* Debts list */}
      <div className="bg-white border border-[#E0ECE8] rounded-2xl p-4 sm:p-5 shadow-subtle">
        {loading ? (
          <div className="py-10 text-center text-xs text-[#52796F]">Yuklanmoqda...</div>
        ) : sortedDebts.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-3 bg-[#F6F8F7] rounded-xl border border-dashed border-[#E0ECE8]">
            <HandCoins className="w-8 h-8 text-[#52796F] mx-auto" />
            <div>
              <h3 className="text-sm font-bold text-[#112521]">Qarz yozuvlari yo‘q</h3>
              <p className="text-xs text-[#52796F] mt-1">
                Nasiyaga bergan mijozlaringizni shu yerga yozing. Qolgan summa va muddat o‘zi hisoblanadi.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="px-4 py-2.5 rounded-xl bg-[#173B35] hover:bg-[#112521] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Birinchi qarzni qo'shish</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {sortedDebts.map((debt) => {
              const paid = isDebtPaid(debt);
              const overdue = isDebtOverdue(debt);
              const remaining = debtRemaining(debt);
              const percent = debt.amount > 0 ? Math.min(100, Math.round((debt.paidAmount / debt.amount) * 100)) : 0;

              return (
                <div
                  key={debt.id}
                  className={`p-3.5 sm:p-4 rounded-xl border ${
                    paid
                      ? 'bg-emerald-50/50 border-emerald-200'
                      : overdue
                      ? 'bg-rose-50/50 border-rose-200'
                      : 'bg-[#F6F8F7] border-[#E0ECE8]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-bold text-[#112521] truncate">{debt.customerName}</h3>
                        {paid ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            To'langan
                          </span>
                        ) : overdue ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                            Muddati o'tgan
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            Qarzdor
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#52796F] mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                        {debt.phone && (
                          <a href={`tel:${debt.phone}`} className="inline-flex items-center gap-1 text-[#173B35] font-semibold">
                            <Phone className="w-3 h-3" />
                            {debt.phone}
                          </a>
                        )}
                        {debt.dueDate && <span>Muddat: {formatDateLabel(debt.dueDate)}</span>}
                        {debt.note && <span className="truncate max-w-full">{debt.note}</span>}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-sm sm:text-base font-black font-mono tabular-nums ${paid ? 'text-emerald-800' : overdue ? 'text-rose-700' : 'text-[#112521]'}`}>
                        {formatSom(paid ? debt.amount : remaining)} so'm
                      </div>
                      <div className="text-[10px] text-[#52796F] font-mono">
                        {paid ? "To'liq to'landi" : `Qoldi · jami ${formatSom(debt.amount)}`}
                      </div>
                    </div>
                  </div>

                  {!paid && (
                    <>
                      <div className="mt-2.5 w-full h-1.5 bg-white rounded-full overflow-hidden border border-[#E0ECE8]">
                        <div className="h-full bg-[#10B981] transition-all duration-300" style={{ width: `${percent}%` }} />
                      </div>
                      <div className="mt-1 text-[10px] text-[#52796F] font-mono">
                        To'langan: {formatSom(debt.paidAmount)} so'm ({percent}%)
                      </div>
                    </>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {!paid && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingId(payingId === debt.id ? null : debt.id);
                          setPayAmount('');
                        }}
                        className="px-3 py-2 rounded-lg bg-[#173B35] hover:bg-[#112521] text-white text-[11px] font-bold cursor-pointer min-h-[36px]"
                      >
                        To'lov qo'shish
                      </button>
                    )}
                    {!paid && (
                      <button
                        type="button"
                        onClick={() => handleTelegramReminder(debt)}
                        className="px-3 py-2 rounded-lg bg-white hover:bg-[#D7F0E5]/50 border border-[#E0ECE8] text-[#173B35] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Telegram eslatma
                      </button>
                    )}
                    {!paid && (
                      <button
                        type="button"
                        onClick={() => handleCopyReminder(debt)}
                        className="px-3 py-2 rounded-lg bg-white hover:bg-[#D7F0E5]/50 border border-[#E0ECE8] text-[#173B35] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                      >
                        {copiedId === debt.id ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedId === debt.id ? 'Nusxa olindi' : 'Matnni nusxalash'}
                      </button>
                    )}

                    <div className="ml-auto flex items-center gap-2">
                      {confirmDeleteId === debt.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDelete(debt)}
                            className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer min-h-[36px]"
                          >
                            Ha, o'chir
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-2 rounded-lg bg-white border border-[#E0ECE8] text-[#112521] text-[11px] font-bold cursor-pointer min-h-[36px]"
                          >
                            Yo'q
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(debt.id)}
                          title="O'chirish"
                          aria-label="O'chirish"
                          className="p-2 rounded-lg text-[#52796F] hover:text-rose-700 hover:bg-rose-50 cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {payingId === debt.id && (
                    <div className="mt-3 p-3 rounded-xl bg-white border border-[#E0ECE8] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoFocus
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder={`Summa (qoldi: ${formatSom(remaining)} so'm)`}
                        className="flex-1 px-3 py-2 rounded-lg border border-[#E0ECE8] bg-[#F6F8F7] text-sm font-mono text-[#112521] focus:outline-none focus:border-[#173B35]"
                      />
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(remaining))}
                        className="px-3 py-2 rounded-lg bg-[#F6F8F7] border border-[#E0ECE8] text-[#173B35] text-[11px] font-bold cursor-pointer"
                      >
                        To'liq ({formatSom(remaining)})
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePayment(debt)}
                        className="px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#0E9F6E] text-white text-[11px] font-bold cursor-pointer"
                      >
                        Saqlash
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
