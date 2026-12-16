import React, { useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, Sparkles, Info, Copy, Check, Upload, Loader2, ArrowLeft, Clock } from 'lucide-react';
import { PLANS } from '../config/plans';
import { useAuth } from '../context/AuthContext';
import {
  createManualOrder,
  submitManualReceipt,
  getManualOrderStatus,
  compressImageToDataUrl,
  formatSom,
  type CreatedManualOrder,
} from '../services/manualPayment';

interface PricingModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PricingModal: React.FC<PricingModalProps> = ({ isOpen, onClose }) => {
  const { user, refreshProfileAndUsage, currentPlan } = useAuth();
  const planRank: Record<string, number> = { free: 0, pro: 1, ultra: 2, admin: 3 };
  const activeRank = planRank[currentPlan.id] ?? 0;
  const activePlanName =
    currentPlan.id === 'admin'
      ? 'Admin'
      : (PLANS[currentPlan.id as 'free' | 'pro' | 'ultra']?.name ?? currentPlan.name);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ plan: 'pro' | 'ultra' | 'auth' | 'general'; message: string } | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paidPlan, setPaidPlan] = useState<'pro' | 'ultra' | null>(null);

  // Karta orqali to'lov oqimi
  const [checkout, setCheckout] = useState<CreatedManualOrder | null>(null);
  const [receiptNote, setReceiptNote] = useState('');
  const [receiptImage, setReceiptImage] = useState<string | null>(null);
  const [receiptImageBusy, setReceiptImageBusy] = useState(false);
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [receiptSent, setReceiptSent] = useState(false);
  const [receiptTelegramSent, setReceiptTelegramSent] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'card' | 'code' | null>(null);

  // Admin tasdiqlashini kutish (polling)
  useEffect(() => {
    if (!checkout?.orderId || !user) return;
    let cancelled = false;
    const activeOrder = checkout;

    const checkStatus = async () => {
      if (cancelled) return;
      try {
        const token = await user.getIdToken();
        if (!token) return;
        const data = await getManualOrderStatus(activeOrder.orderId, token);
        if (cancelled) return;
        if (data.status === 'paid') {
          const plan = data.plan === 'ultra' ? 'ultra' : activeOrder.plan;
          setPaymentStatus("To'lov tasdiqlandi! Tarifingiz faollashdi.");
          setPaidPlan(plan);
          setCheckout(null);
          setReceiptNote('');
          setReceiptImage(null);
          setReceiptSent(false);
          setReceiptError(null);
          void refreshProfileAndUsage();
        } else if (data.status === 'rejected') {
          setErrorState({
            plan: activeOrder.plan,
            message: "To'lov rad etildi. Savollar bo'lsa, administrator bilan bog'laning.",
          });
          setCheckout(null);
          setReceiptNote('');
          setReceiptImage(null);
          setReceiptSent(false);
          setReceiptError(null);
        }
      } catch (err) {
        // Tarmoq xatosi — keyingi urinishda qayta tekshiriladi
        console.error('Manual payment status polling error', err);
      }
    };

    void checkStatus();
    const interval = setInterval(checkStatus, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [checkout, user, refreshProfileAndUsage]);

  const handleCopy = async (text: string, field: 'card' | 'code') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setCopied(field);
      setTimeout(() => setCopied((prev) => (prev === field ? null : prev)), 1800);
    } catch {
      // ignore
    }
  };

  const handlePayment = async (plan: 'pro' | 'ultra') => {
    if (!user) {
      setErrorState({ plan: 'auth', message: "To'lov qilish uchun tizimga kirishingiz kerak." });
      return;
    }
    setLoadingPlan(plan);
    setErrorState(null);
    setPaymentStatus(null);
    try {
      const token = await user.getIdToken(true);
      const order = await createManualOrder(plan, token);
      setCheckout(order);
      setReceiptNote('');
      setReceiptImage(null);
      setReceiptSent(false);
      setReceiptTelegramSent(false);
      setReceiptError(null);
      setCopied(null);
    } catch (err: any) {
      setErrorState({
        plan,
        message: err?.message || "To'lovni boshlashda xatolik yuz berdi.",
      });
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReceiptError(null);
    setReceiptImageBusy(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setReceiptImage(dataUrl);
    } catch (err: any) {
      setReceiptError(err?.message || "Rasmni tayyorlab bo'lmadi.");
    } finally {
      setReceiptImageBusy(false);
    }
  };

  const handleSendReceipt = async () => {
    if (!user || !checkout) return;
    if (!receiptImage && !receiptNote.trim()) {
      setReceiptError("Chek rasmini yuklang yoki izoh yozing.");
      return;
    }
    setSendingReceipt(true);
    setReceiptError(null);
    try {
      const token = await user.getIdToken(true);
      const res = await submitManualReceipt(
        checkout.orderId,
        {
          note: receiptNote.trim(),
          ...(receiptImage ? { screenshotDataUrl: receiptImage } : {}),
        },
        token
      );
      if (res.status === 'paid') {
        setPaymentStatus("To'lov tasdiqlandi! Tarifingiz faollashdi.");
        setPaidPlan(checkout.plan);
        setCheckout(null);
        void refreshProfileAndUsage();
      } else {
        setReceiptSent(true);
        setReceiptTelegramSent(res.telegramSent);
      }
    } catch (err: any) {
      setReceiptError(err?.message || "Chekni yuborishda xatolik yuz berdi.");
    } finally {
      setSendingReceipt(false);
    }
  };

  const handleBackToPlans = () => {
    setCheckout(null);
    setReceiptNote('');
    setReceiptImage(null);
    setReceiptSent(false);
    setReceiptTelegramSent(false);
    setReceiptError(null);
    setErrorState(null);
  };

  // Prevent background body scroll chaining while modal is active
  useEffect(() => {
    if (!isOpen) return;

    const originalOverflow = document.body.style.overflow;
    const originalOverscroll = document.body.style.overscrollBehavior;
    const originalTouchAction = document.body.style.touchAction;

    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';

    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.overscrollBehavior = originalOverscroll;
      document.body.style.touchAction = originalTouchAction;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#251A14]/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-hidden overscroll-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        className="bg-white rounded-3xl max-w-3xl w-full shadow-modal border border-[#E0ECE8] flex flex-col max-h-[92dvh] sm:max-h-[90vh] overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pricing-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {paymentStatus && (
          <div className="p-4 bg-green-50 text-green-800 text-center font-bold">
            {paymentStatus}
          </div>
        )}
        {/* Sticky/Fixed Header - Always stays at top, X close button always accessible */}
        <div className="shrink-0 px-6 sm:px-8 pt-6 pb-4 border-b border-[#E0ECE8] flex items-start justify-between gap-4 bg-white z-10">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#52796F]">
              <Sparkles className="w-3.5 h-3.5 text-[#F5B85C]" />
              <span>Tarif rejalari va imkoniyatlar</span>
            </div>
            <h3 id="pricing-modal-title" className="text-xl font-bold text-[#173B35] mt-1">
              BESTO obuna shartlari
            </h3>
            <p className="text-xs text-[#52796F] mt-0.5">
              Biznesingiz hajmiga mos tarifni tanlang. To'lov admin tomonidan tasdiqlangach, yangi imkoniyatlar darhol faollashadi.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Yopish"
            className="text-[#52796F] hover:text-[#112521] p-2 rounded-xl hover:bg-[#F6F8F7] transition-colors btn-tactile shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content Container */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain p-6 sm:p-8 space-y-6 touch-pan-y"
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehaviorY: 'contain',
          }}
        >
          {paidPlan && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl space-y-2">
              <p className="text-sm font-extrabold text-emerald-900">🎉 {PLANS[paidPlan].name} tarifi faollashdi!</p>
              <p className="text-xs font-semibold text-emerald-800">Sizga quyidagi imkoniyatlar ochildi:</p>
              <div className="space-y-1.5">
                {PLANS[paidPlan].features.map((feat, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs text-emerald-900">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="mt-1 w-full sm:w-auto min-h-[40px] px-4 py-2 bg-[#173B35] hover:bg-[#112521] text-white text-xs font-bold rounded-xl transition cursor-pointer"
              >
                Tushunarli, boshlash
              </button>
            </div>
          )}

          {errorState?.plan === 'auth' && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 font-medium">
              {errorState.message}
            </div>
          )}

          {/* Checkout: Karta orqali to'lov */}
          {checkout ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleBackToPlans}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#52796F] hover:text-[#173B35] min-h-[36px] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Tariflarga qaytish</span>
                </button>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-[#D7F0E5] text-[#173B35]">
                  {PLANS[checkout.plan].name} tarifi
                </span>
              </div>

              <div className="bg-[#F6F8F7] border-2 border-[#173B35] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#52796F]">To'lov summasi</p>
                  <p className="text-2xl sm:text-3xl font-black text-[#173B35] font-mono">
                    {formatSom(checkout.amount)}
                  </p>
                </div>

                {/* Karta raqami */}
                <div className="bg-white rounded-xl border border-[#E0ECE8] p-3.5 space-y-1.5">
                  <p className="text-[11px] font-semibold text-gray-500">Karta raqami (shu kartaga o'tkazing)</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-base sm:text-lg font-extrabold tracking-wide text-[#112521] break-all">
                      {checkout.cardNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(checkout.cardNumber.replace(/\s+/g, ''), 'card')}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg bg-[#D7F0E5] text-[#173B35] text-[11px] font-bold cursor-pointer"
                    >
                      {copied === 'card' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied === 'card' ? 'Nusxalandi' : 'Nusxalash'}</span>
                    </button>
                  </div>
                  <p className="text-xs text-gray-600">Karta egasi: <span className="font-bold text-[#112521]">{checkout.cardOwner}</span></p>
                </div>

                {/* Buyurtma kodi */}
                <div className="bg-[#FFF8EA] rounded-xl border border-[#F5B85C]/60 p-3.5 space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8A5A12]">Buyurtma kodi (izohda yozing yoki chekda ko'rsating)</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-lg font-black tracking-wider text-[#173B35]">#{checkout.code}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(checkout.code, 'code')}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg bg-white border border-[#F5B85C] text-[#173B35] text-[11px] font-bold cursor-pointer"
                    >
                      {copied === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied === 'code' ? 'Nusxalandi' : 'Nusxalash'}</span>
                    </button>
                  </div>
                </div>

                {/* Qadamlar */}
                <ol className="text-xs text-[#173B35]/90 space-y-1.5 list-decimal list-inside">
                  <li>Yuqoridagi kartaga <strong>{formatSom(checkout.amount)}</strong> o'tkazing.</li>
                  <li>To'lov chekini (skrinshotini) pastga yuklang yoki izoh yozing.</li>
                  <li>Admin tasdiqlagach, <strong>{PLANS[checkout.plan].name}</strong> tarifi avtomatik ochiladi.</li>
                </ol>

                {receiptSent ? (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                    <p className="text-xs font-extrabold text-emerald-900 flex items-center gap-2">
                      <Clock className="w-4 h-4" />
                      <span>Chek yuborildi. Admin tasdiqlashini kutmoqda...</span>
                    </p>
                    <p className="text-[11px] text-emerald-800 leading-relaxed">
                      {receiptTelegramSent
                        ? "Chekingiz adminning Telegramiga ham yuborildi. "
                        : "Chekingiz admin panelda ko'rindi. "}
                      Tasdiqlangach, bu oyna avtomatik yangilanadi va tarifingiz ochiladi. Oynani yopmang yoki keyinroq qayta oching.
                    </p>
                    <div className="flex items-center gap-2 text-[11px] font-bold text-emerald-800">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Tekshirilmoqda...</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-[#112521] mb-1.5">
                        To'lov cheki (skrinshot)
                      </label>
                      <label className="flex items-center justify-center gap-2 w-full min-h-[44px] px-3 py-2.5 rounded-xl border-2 border-dashed border-[#173B35]/30 bg-white text-xs font-bold text-[#173B35] cursor-pointer hover:bg-[#F6F8F7]">
                        {receiptImageBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Upload className="w-4 h-4" />
                        )}
                        <span>{receiptImage ? "Boshqa rasm tanlash" : 'Chek rasmini tanlash (JPG, PNG)'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleFileChange}
                          disabled={receiptImageBusy}
                        />
                      </label>
                      {receiptImage && (
                        <div className="mt-2 flex items-center gap-3">
                          <img
                            src={receiptImage}
                            alt="Chek skrinshoti"
                            className="w-16 h-16 object-cover rounded-lg border border-[#E0ECE8]"
                          />
                          <button
                            type="button"
                            onClick={() => setReceiptImage(null)}
                            className="text-[11px] font-bold text-rose-700 min-h-[36px] px-2 cursor-pointer"
                          >
                            O'chirish
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#112521] mb-1.5">
                        Izoh (ixtiyoriy)
                      </label>
                      <textarea
                        value={receiptNote}
                        onChange={(e) => setReceiptNote(e.target.value)}
                        maxLength={300}
                        rows={2}
                        placeholder="Masalan: to'lov qildim, ismim ... / karta oxirgi 4 raqami"
                        className="w-full px-3 py-2.5 rounded-xl border border-[#E0ECE8] text-xs text-[#112521] bg-white resize-none focus:outline-none focus:ring-2 focus:ring-[#173B35]/30"
                      />
                    </div>

                    {receiptError && (
                      <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                        {receiptError}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={handleSendReceipt}
                      disabled={sendingReceipt || receiptImageBusy}
                      className="w-full py-3 px-4 min-h-[44px] bg-[#173B35] hover:bg-[#112521] text-white rounded-xl font-bold text-xs transition-all btn-tactile disabled:opacity-50 cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      {sendingReceipt ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Yuborilmoqda...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Chekni yuborish</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Notice on payments & authoritative security */}
              <div className="p-3.5 bg-[#F6F8F7] border border-[#D7F0E5] rounded-2xl text-xs text-[#173B35] flex items-start gap-2.5">
                <Info className="w-4 h-4 text-[#173B35] shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>To'lov va xavfsizlik:</strong> Pro va Ultra tariflariga o'tish karta orqali amalga oshiriladi.
                  Kartaga to'lov qilib, chekni yuboring. Admin tasdiqlagach, tarifingiz va kvotalaringiz darhol faollashadi.
                  To'lov bir martalik: obuna avtomatik uzaytirilmaydi va kartangizdan keyingi oylar uchun pul yechilmaydi.
                </div>
              </div>

              {/* 3 Plans Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Free Plan */}
                <div className="bg-white border-2 border-[#D7F0E5] rounded-2xl p-5 shadow-card flex flex-col justify-between space-y-4 relative">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#173B35]">
                        {PLANS.free.name}
                      </span>
                      {currentPlan.id === 'free' ? (
                        <span className="text-[10px] font-bold text-[#173B35] bg-[#D7F0E5] px-2 py-0.5 rounded-full">
                          Faol tarif
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-[#52796F] bg-[#F6F8F7] border border-[#E0ECE8] px-2 py-0.5 rounded-full">
                          {PLANS.free.badge}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-2xl font-extrabold text-[#173B35] font-mono">
                        {PLANS.free.priceLabel}
                      </div>
                      <p className="text-[11px] text-[#173B35]/70 mt-1">
                        {PLANS.free.description}
                      </p>
                    </div>

                    <div className="p-3 bg-[#F6F8F7] rounded-xl border border-[#E0ECE8] space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#173B35]/80">Kunlik reklama matnlari:</span>
                        <strong className="text-[#173B35] font-mono">{PLANS.free.dailyAdLimit} ta</strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#173B35]/80">Shaxsiy shablonlar:</span>
                        <strong className="text-[#173B35] font-mono">{PLANS.free.customTemplateLimit} ta</strong>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#E0ECE8] text-xs text-[#173B35]/80">
                      {PLANS.free.features.map((feat, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#173B35] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    disabled
                    className="w-full py-2.5 px-4 text-xs font-bold text-[#173B35]/70 bg-[#F6F8F7] border border-[#D7F0E5] rounded-xl opacity-90 cursor-default"
                  >
                    {currentPlan.id === 'free'
                      ? 'Hozirgi faol tarifingiz'
                      : `Sizda ${activePlanName} tarifi faol`}
                  </button>
                </div>

                {/* Pro Plan */}
                <div className="bg-white border-2 border-[#F5B85C] rounded-2xl p-5 shadow-card flex flex-col justify-between space-y-4 relative">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#173B35]">
                        {PLANS.pro.name}
                      </span>
                      {currentPlan.id === 'pro' ? (
                        <span className="text-[10px] font-bold text-[#173B35] bg-[#D7F0E5] px-2 py-0.5 rounded-full">
                          Faol tarif
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-[#173B35] bg-[#F5B85C]/30 border border-[#F5B85C] px-2 py-0.5 rounded-full">
                          {PLANS.pro.badge}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-2xl font-extrabold text-[#173B35] font-mono">
                        {PLANS.pro.priceLabel}
                      </div>
                      <p className="text-[11px] text-[#173B35]/70 mt-1">
                        {PLANS.pro.description}
                      </p>
                    </div>

                    <div className="p-3 bg-[#F6F8F7] rounded-xl border border-[#E0ECE8] space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#173B35]/80">Kunlik reklama matnlari:</span>
                        <strong className="text-[#173B35] font-mono">{PLANS.pro.dailyAdLimit} ta</strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#173B35]/80">Shaxsiy shablonlar:</span>
                        <strong className="text-[#173B35] font-mono">{PLANS.pro.customTemplateLimit} ta</strong>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#E0ECE8] text-xs text-[#173B35]/80">
                      {PLANS.pro.features.map((feat, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#173B35] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <button
                      onClick={() => handlePayment('pro')}
                      disabled={currentPlan.id === 'pro' || activeRank > 1 || loadingPlan === 'pro'}
                      className={`w-full py-3 px-4 min-h-[44px] rounded-xl font-bold transition-all btn-tactile ${
                        currentPlan.id === 'pro' || activeRank > 1
                          ? 'bg-[#F6F8F7] text-[#173B35]/70 border border-[#D7F0E5] cursor-default'
                          : 'bg-[#173B35] hover:bg-[#112521] text-white disabled:opacity-50 shadow-xs cursor-pointer'
                      }`}
                    >
                      {currentPlan.id === 'pro'
                        ? 'Hozirgi faol tarifingiz'
                        : activeRank > 1
                          ? `Sizda ${activePlanName} tarifi faol`
                          : loadingPlan === 'pro'
                            ? 'Kutilmoqda...'
                            : "Karta orqali to'lash"}
                    </button>
                    {errorState?.plan === 'pro' && (
                      <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2 mt-2 text-center">
                        {errorState.message}
                      </p>
                    )}
                  </div>
                </div>

                {/* Ultra Plan */}
                <div className="bg-[#173B35] text-white rounded-2xl p-5 shadow-card flex flex-col justify-between space-y-4 relative border border-[#112521]">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#D7F0E5]">
                        {PLANS.ultra.name}
                      </span>
                      {currentPlan.id === 'ultra' ? (
                        <span className="text-[10px] font-bold text-[#173B35] bg-[#D7F0E5] px-2 py-0.5 rounded-full shadow-xs">
                          Faol tarif
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-[#173B35] bg-[#F5B85C] px-2 py-0.5 rounded-full shadow-xs">
                          {PLANS.ultra.badge}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-2xl font-extrabold text-[#F5B85C] font-mono">
                        {PLANS.ultra.priceLabel}
                      </div>
                      <p className="text-[11px] text-[#D7F0E5]/80 mt-1">
                        {PLANS.ultra.description}
                      </p>
                    </div>

                    <div className="p-3 bg-[#112521] rounded-xl border border-white/10 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#D7F0E5]/80">Kunlik reklama matnlari:</span>
                        <strong className="text-[#F5B85C] font-mono">{PLANS.ultra.dailyAdLimit} ta</strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#D7F0E5]/80">Shaxsiy shablonlar:</span>
                        <strong className="text-[#F5B85C] font-mono">{PLANS.ultra.customTemplateLimit}+ ta</strong>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-white/15 text-xs text-[#D7F0E5]">
                      {PLANS.ultra.features.map((feat, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#F5B85C] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <button
                      onClick={() => handlePayment('ultra')}
                      disabled={currentPlan.id === 'ultra' || activeRank > 2 || loadingPlan === 'ultra'}
                      className={`w-full py-3 px-4 min-h-[44px] rounded-xl font-extrabold transition-all btn-tactile ${
                        currentPlan.id === 'ultra' || activeRank > 2
                          ? 'bg-white/10 text-[#D7F0E5]/70 border border-white/15 cursor-default'
                          : 'bg-[#F5B85C] hover:bg-[#E2A448] text-[#173B35] disabled:opacity-50 shadow-md cursor-pointer'
                      }`}
                    >
                      {currentPlan.id === 'ultra'
                        ? 'Hozirgi faol tarifingiz'
                        : activeRank > 2
                          ? `Sizda ${activePlanName} tarifi faol`
                          : loadingPlan === 'ultra'
                            ? 'Kutilmoqda...'
                            : "Karta orqali to'lash"}
                    </button>
                    {errorState?.plan === 'ultra' && (
                      <p className="text-xs text-rose-200 bg-rose-950/60 border border-rose-400/30 rounded-lg p-2 mt-2 text-center">
                        {errorState.message}
                      </p>
                    )}
                    {paidPlan === 'ultra' && (
                      <p className="text-xs text-emerald-200 mt-2 text-center font-bold">Faollashdi!</p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
