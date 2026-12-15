import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, X } from 'lucide-react';
import { resetSystemMemory, ResetSystemResult } from '../services/systemResetService';

interface SystemResetModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
}

const RESET_ITEMS = [
  'Tovarlar, buyurtmalar va ombor qoldiqlari',
  'Mijozlar (CRM), moliya va xarajatlar yozuvlari',
  "Ta'minotchilar, xodimlar, filiallar va keshbek",
  "Biznes profili, reja, diagnostika va reklama tarixi",
  'Qurilmadagi barcha BESTO xotirasi (kesh, qoralama, tarix)',
];

export const SystemResetModal: React.FC<SystemResetModalProps> = ({ isOpen, onClose, userId }) => {
  const [status, setStatus] = useState<'confirm' | 'working' | 'done'>('confirm');
  const [result, setResult] = useState<ResetSystemResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      setStatus('confirm');
      setResult(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && status !== 'working') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, status, onClose]);

  if (!isOpen) return null;

  const handleReset = async () => {
    setStatus('working');
    const res = await resetSystemMemory(userId);
    setResult(res);
    setStatus('done');
    if (res.failedCollections.length === 0) {
      window.setTimeout(() => {
        window.location.hash = 'home';
        window.location.reload();
      }, 1200);
    }
  };

  const handleReload = () => {
    window.location.hash = 'home';
    window.location.reload();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
        onClick={() => status !== 'working' && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-modal-title"
        className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-[#E0ECE8] overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-[#E0ECE8]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center">
              <RotateCcw className="w-4 h-4" />
            </div>
            <h3 id="reset-modal-title" className="text-base font-extrabold text-[#112521]">
              Tizimni boshdan boshlash
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={status === 'working'}
            aria-label="Yopish"
            className="p-2 rounded-xl text-[#173B35]/60 hover:text-[#173B35] hover:bg-[#F6F8F7] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {status === 'confirm' && (
            <>
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-900 leading-relaxed">
                  Bu amal <strong>qaytarilmaydi</strong>. Noto'g'ri kiritilgan ma'lumotlar va tarix butunlay o'chib,
                  tizim noldan boshlanadi. Obuna (tarif) va sozlamalar saqlanadi.
                </p>
              </div>

              <div>
                <p className="text-[11px] font-bold text-[#112521] uppercase tracking-wider mb-2">O'chadi:</p>
                <ul className="space-y-1.5">
                  {RESET_ITEMS.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs text-gray-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0 mt-1.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E0ECE8] bg-white text-[#173B35] text-xs font-bold hover:bg-[#F6F8F7] transition cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Ha, hammasini o'chirish</span>
                </button>
              </div>
            </>
          )}

          {status === 'working' && (
            <div className="py-8 flex flex-col items-center justify-center space-y-3 text-center">
              <Loader2 className="w-9 h-9 text-[#173B35] animate-spin" />
              <p className="text-sm font-bold text-[#112521]">Tizim xotirasi tozalanmoqda...</p>
              <p className="text-xs text-gray-500">Ma'lumotlar o'chirilmoqda, biroz kuting</p>
            </div>
          )}

          {status === 'done' && result && (
            <div className="py-4 space-y-4 text-center">
              {result.failedCollections.length === 0 ? (
                <>
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <div>
                    <p className="text-sm font-bold text-[#112521]">Tizim tozalandi!</p>
                    <p className="text-xs text-gray-600 mt-1">
                      {result.deletedDocs} ta yozuv o'chirildi. Sahifa yangilanmoqda...
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
                  <div>
                    <p className="text-sm font-bold text-[#112521]">Qurilma xotirasi tozalandi</p>
                    <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                      Ba'zi yozuvlarni serverdan o'chirish imkoni bo'lmadi (internet uzilgan bo'lishi mumkin).
                      Internetni tekshirib, qayta urinib ko'ring.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleReload}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#173B35] hover:bg-[#112521] text-white text-xs font-bold transition cursor-pointer"
                  >
                    Sahifani yangilash
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
