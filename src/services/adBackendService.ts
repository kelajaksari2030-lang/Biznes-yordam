/**
 * BiznesYordam (BESTO) - Client Service for Backend-Enforced Gemini AI Generation
 *
 * Securely communicates with:
 * 1. Express Backend Web Service (VITE_BACKEND_API_URL or local http://localhost:10000)
 * 2. Or Firebase Cloud Functions callable (generateAd fallback)
 *
 * Strict Enforcement:
 * - Always sends Firebase Authentication ID token
 * - Never holds or accesses Gemini API keys or SDKs in frontend
 * - Surfaces honest unconfigured/upstream/timeout errors so UI can offer explicit offline fallback
 */

import { httpsCallable } from 'firebase/functions';
import { functions, auth } from './firebase';
import { AdFormData } from '../types';
import {
  BACKEND_URL_NOT_CONFIGURED_MESSAGE,
  getConfiguredBackendUrl,
  normalizeBackendBaseUrl,
  resolveBackendBaseUrl as resolveSharedBackendBaseUrl,
} from './backendConfig';

export interface BackendQuotaMeta {
  adCount: number;
  dailyLimit: number;
  remaining: number;
  plan: 'free' | 'pro' | 'ultra';
  date: string;
}

export interface BackendAdResponse extends BackendQuotaMeta {
  success: boolean;
  source?: 'gemini' | 'functions';
  model?: string;
  adText: string;
  headline?: string;
  hashtags?: string[];
}

export interface BackendAiEnvelope<T> extends BackendQuotaMeta {
  success: boolean;
  source: 'gemini';
  model: string;
  data: T;
}

export type BackendErrorCode =
  | 'unauthenticated'
  | 'quota_exceeded'
  | 'invalid_argument'
  | 'gemini_not_configured'
  | 'gemini_timeout'
  | 'gemini_upstream_error'
  | 'gemini_invalid_response'
  | 'service_unavailable'
  | 'unknown';

export interface BackendAdError {
  code: BackendErrorCode;
  message: string;
  details?: {
    currentCount?: number;
    dailyLimit?: number;
    remaining?: number;
    plan?: string;
    date?: string;
  };
}

// Configured builder URL from VITE_BACKEND_API_URL (empty when missing/invalid).
export const RENDER_BACKEND_URL: string = normalizeBackendBaseUrl(getConfiguredBackendUrl());

export function resolveBackendBaseUrl(): string {
  return resolveSharedBackendBaseUrl(RENDER_BACKEND_URL);
}

/**
 * Checks whether an Express backend base URL is configured/resolvable
 */
export function isRenderBackendConfigured(): boolean {
  return !!resolveBackendBaseUrl();
}

function mapHttpErrorJson(status: number, json: any): BackendAdError {
  if (status === 429 || json?.error === 'quota_exceeded') {
    return {
      code: 'quota_exceeded',
      message:
        json?.message ||
        "Bugun uchun belgilangan kunlik AI limiti to'ldi. Yangi kvota ertaga beriladi.",
      details: json?.details,
    };
  }

  if (status === 400 || json?.error === 'invalid_argument') {
    return {
      code: 'invalid_argument',
      message: json?.message || "Kiritilgan ma'lumotlarda xatolik bor.",
    };
  }

  if (status === 503 && json?.error === 'gemini_not_configured') {
    return {
      code: 'gemini_not_configured',
      message:
        json?.message ||
        "Serverda Gemini AI kaliti sozlanmagan. Haqiqiy AI javoblari uchun backend muhitida API kalitini kiriting.",
    };
  }

  if (status === 504 || json?.error === 'gemini_timeout') {
    return {
      code: 'gemini_timeout',
      message:
        json?.message ||
        "Gemini AI javob berish vaqti tugadi. Iltimos, birozdan so'ng qayta urinib ko'ring.",
    };
  }

  if (json?.error === 'gemini_invalid_response') {
    return {
      code: 'gemini_invalid_response',
      message:
        json?.message || "Gemini AI javobi kutilgan formatda kelmadi. Qayta urinib ko'ring.",
    };
  }

  if (status === 502 || json?.error === 'gemini_upstream_error') {
    return {
      code: 'gemini_upstream_error',
      message:
        json?.message || "Gemini AI xizmatiga ulanishda xatolik yuz berdi.",
    };
  }

  if (
    json?.error === 'credentials_missing' ||
    (typeof json?.message === 'string' && json.message.includes('Could not load the default credentials'))
  ) {
    return {
      code: 'service_unavailable',
      message:
        "Backend serverida Firebase Service Account kaliti kiritilmagan. Iltimos, FIREBASE_SERVICE_ACCOUNT_KEY ni sozlang.",
    };
  }

  if (json?.error === 'permission_denied') {
    return {
      code: 'service_unavailable',
      message:
        json?.message ||
        "Firebase Firestore ruxsat xatosi (PERMISSION_DENIED). Administratorga murojaat qiling.",
    };
  }

  if (status === 401) {
    return {
      code: 'unauthenticated',
      message: json?.message || "Tizimga kirish muddati tugagan. Qaytadan kiring.",
    };
  }

  if (status === 403) {
    return {
      code: 'service_unavailable',
      message:
        json?.message ||
        "Server bu so'rovga ruxsat bermadi. Iltimos, administratorga murojaat qiling.",
    };
  }

  if (status === 404) {
    return {
      code: 'service_unavailable',
      message:
        "AI xizmati topilmadi. Backend server yangilanmagan yoki manzil noto'g'ri bo'lishi mumkin.",
    };
  }

  if (json?.error === 'gemini_upstream_error' || status === 503) {
    return {
      code: 'gemini_upstream_error',
      message:
        json?.message || "AI xizmati hozir band. Iltimos, biroz kutib, qayta urinib ko'ring.",
    };
  }

  if (status >= 500) {
    return {
      code: 'service_unavailable',
      message:
        "Backend serverda vaqtincha xatolik yuz berdi. Iltimos, keyinroq qayta urinib ko'ring.",
    };
  }

  return {
    code: 'unknown',
    message: json?.message || `Server xatosi (${status})`,
  };
}

export interface BackendRequestOptions {
  /** Override the resolved backend base URL (used by tests). */
  baseUrl?: string;
  /** Per-attempt timeout in milliseconds (default: 90000). */
  timeoutMs?: number;
  /** Delay before retrying a failed network request (default: 2500). */
  retryDelayMs?: number;
  /** Delay before showing the cold-start status message (default: 3500). */
  statusDelayMs?: number;
}

/**
 * Generic helper to call any Express AI endpoint with Firebase Auth ID token,
 * cold-start retry, and 401 token refresh.
 */
function isTimeoutError(err: any): boolean {
  return err?.name === 'AbortError' || err?.name === 'TimeoutError';
}

/**
 * Sends one POST request with its own timeout and parses JSON safely.
 * A fresh AbortController is created for every attempt, including retries.
 */
async function postJsonWithTimeout(
  endpoint: string,
  idToken: string,
  payload: unknown,
  timeoutMs: number
): Promise<{ response: Response; json: any }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    let json: any = {};
    try {
      json = await response.json();
    } catch {
      json = {};
    }
    return { response, json };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function requestAiFromBackend<TPayload extends Record<string, any>, TResponse>(
  path: string,
  payload: TPayload,
  onStatusMessage?: (status: string) => void,
  options?: BackendRequestOptions
): Promise<{ data?: TResponse; error?: BackendAdError }> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return {
      error: {
        code: 'unauthenticated',
        message: "Tizimga kirmagansiz. AI funksiyalaridan foydalanish uchun Google orqali kiring.",
      },
    };
  }

  const baseUrl = options?.baseUrl
    ? normalizeBackendBaseUrl(options.baseUrl)
    : resolveBackendBaseUrl();
  if (!baseUrl) {
    return {
      error: {
        code: 'service_unavailable',
        message: BACKEND_URL_NOT_CONFIGURED_MESSAGE,
      },
    };
  }

  const timeoutMs = options?.timeoutMs ?? 90000;
  const retryDelayMs = options?.retryDelayMs ?? 2500;
  const statusDelayMs = options?.statusDelayMs ?? 3500;

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken(true);
  } catch (tokenErr) {
    console.error('Failed to retrieve Firebase ID token:', tokenErr);
    return {
      error: {
        code: 'unauthenticated',
        message: "Autentifikatsiya tokenini olishda xatolik yuz berdi. Iltimos, qaytadan kiring.",
      },
    };
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const endpoint = `${baseUrl}${normalizedPath}`;

  const sleepTimer = setTimeout(() => {
    if (onStatusMessage) {
      onStatusMessage(
        "Server javobi kutilmoqda (bepul server uyqudan uyg'onayotgan bo'lishi mumkin)..."
      );
    }
  }, statusDelayMs);

  try {
    let firstResult: { response: Response; json: any };
    try {
      firstResult = await postJsonWithTimeout(endpoint, idToken, payload, timeoutMs);
    } catch (firstFetchErr: any) {
      if (isTimeoutError(firstFetchErr)) {
        throw firstFetchErr;
      }
      if (onStatusMessage) {
        onStatusMessage("Backend serveri bilan qayta bog'lanilmoqda...");
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      firstResult = await postJsonWithTimeout(endpoint, idToken, payload, timeoutMs);
    }

    clearTimeout(sleepTimer);
    const { response, json } = firstResult;

    if (response.ok && json?.success) {
      return { data: json as TResponse };
    }

    if (response.status === 401) {
      try {
        const freshToken = await currentUser.getIdToken(true);
        const retryResult = await postJsonWithTimeout(endpoint, freshToken, payload, timeoutMs);
        if (retryResult.response.ok && retryResult.json?.success) {
          return { data: retryResult.json as TResponse };
        }
        if (retryResult.response.status !== 401) {
          return { error: mapHttpErrorJson(retryResult.response.status, retryResult.json) };
        }
        if (retryResult.json?.message) {
          json.message = retryResult.json.message;
        }
      } catch (refreshErr: any) {
        if (isTimeoutError(refreshErr)) {
          return {
            error: {
              code: 'gemini_timeout',
              message: "Serverdan javob kutish vaqti tugadi. Birozdan so'ng qayta urinib ko'ring.",
            },
          };
        }
        console.error('Failed to retry with fresh token:', refreshErr);
      }

      return {
        error: {
          code: 'unauthenticated',
          message: json?.message || "Tizimga kirish muddati tugagan. Qaytadan kiring.",
        },
      };
    }

    return { error: mapHttpErrorJson(response.status, json) };
  } catch (err: any) {
    clearTimeout(sleepTimer);
    console.error(`Fetch to AI endpoint ${endpoint} failed:`, err);

    if (isTimeoutError(err)) {
      return {
        error: {
          code: 'gemini_timeout',
          message:
            "Serverdan javob kutish vaqti tugadi. Birozdan so'ng qayta urinib ko'ring.",
        },
      };
    }

    return {
      error: {
        code: 'service_unavailable',
        message:
          "Backend serveriga ulanib bo'lmadi. Internet, server holati yoki ruxsat etilgan domen (CORS) sozlamalarini tekshirib, qayta urinib ko'ring.",
      },
    };
  }
}

/**
 * Requests ad generation from the authoritative backend.
 * Uses Express backend (Render / localhost) if available, or Firebase Cloud Functions callable.
 */
export async function requestAdGenerationFromBackend(
  formData: AdFormData & { simulatedTier?: string },
  onStatusMessage?: (status: string) => void
): Promise<{ data?: BackendAdResponse; error?: BackendAdError }> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return {
      error: {
        code: 'unauthenticated',
        message: "Tizimga kirmagansiz. Reklama matnini yaratish uchun Google orqali kiring.",
      },
    };
  }

  const baseUrl = resolveBackendBaseUrl();
  if (baseUrl) {
    const res = await requestAiFromBackend<typeof formData, BackendAdResponse>(
      '/api/generate-ad',
      formData,
      onStatusMessage
    );
    if (res.data) {
      return {
        data: {
          success: true,
          source: res.data.source || 'gemini',
          model: res.data.model,
          adText: res.data.adText,
          headline: res.data.headline,
          hashtags: res.data.hashtags,
          adCount: res.data.adCount,
          dailyLimit: res.data.dailyLimit,
          remaining: res.data.remaining,
          plan: res.data.plan,
          date: res.data.date,
        },
      };
    }
    return { error: res.error };
  }

  if (functions) {
    return callFirebaseCallable(formData);
  }

  return {
    error: {
      code: 'service_unavailable',
      message: BACKEND_URL_NOT_CONFIGURED_MESSAGE,
    },
  };
}

async function callFirebaseCallable(
  formData: AdFormData
): Promise<{ data?: BackendAdResponse; error?: BackendAdError }> {
  try {
    const generateAdCallable = httpsCallable<AdFormData, BackendAdResponse>(
      functions,
      'generateAd'
    );

    const result = await generateAdCallable(formData);
    return { data: { ...result.data, source: 'functions' } };
  } catch (err: any) {
    console.error('Firebase callable ad generation failed:', err);

    const errorCode = err?.code;
    const errorMessage = err?.message || '';
    const details = err?.details;

    if (errorCode === 'functions/unauthenticated' || errorCode === 'unauthenticated') {
      return {
        error: {
          code: 'unauthenticated',
          message: "Tizimga kirmagansiz. Reklama yaratish uchun Google orqali kiring.",
        },
      };
    }

    if (errorCode === 'functions/resource-exhausted' || errorCode === 'resource-exhausted') {
      return {
        error: {
          code: 'quota_exceeded',
          message:
            errorMessage ||
            "Bugun uchun belgilangan reklama limiti to'ldi. Yangi kvota ertaga beriladi.",
          details,
        },
      };
    }

    if (errorCode === 'functions/invalid-argument' || errorCode === 'invalid-argument') {
      return {
        error: {
          code: 'invalid_argument',
          message: errorMessage || "Kiritilgan ma'lumotlarda xatolik bor.",
        },
      };
    }

    if (
      errorCode === 'functions/not-found' ||
      errorCode === 'functions/unavailable' ||
      errorMessage.includes('NOT_FOUND')
    ) {
      return {
        error: {
          code: 'service_unavailable',
          message: BACKEND_URL_NOT_CONFIGURED_MESSAGE,
        },
      };
    }

    return {
      error: {
        code: 'unknown',
        message: errorMessage || "Noma'lum server xatoligi yuz berdi.",
      },
    };
  }
}
