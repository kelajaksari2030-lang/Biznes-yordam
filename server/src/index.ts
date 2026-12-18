/**
 * BiznesYordam - Standalone Express Backend Web Service for Render
 * Enforces daily AI generation quotas via Firebase Admin SDK & Named Firestore Database
 */

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { createHash } from 'node:crypto';
import { requireFirebaseAuth, AuthenticatedRequest } from './authMiddleware.js';
import { parseCorsOrigins } from './corsConfig.js';
import { createRateLimiter } from './rateLimit.js';
import {
  enforceQuotaAndGenerateAd,
  executeWithAiQuota,
  QuotaExceededError,
  QuotaStore,
  VerifiedIdentity,
} from './quotaService.js';
import {
  createOrder,
  handleClickPrepare,
  handleClickComplete,
  handleClickCancel,
} from './clickService.js';
import {
  NAMED_DATABASE_ID,
  PROJECT_ID,
  adminDb,
} from './firebaseAdmin.js';
import {
  ManualPaymentError,
  createManualOrder,
  getManualPaymentConfig,
  saveManualPaymentConfig,
  detectAdminTelegramChat,
  getManualOrderForUser,
  submitManualReceipt,
  listManualOrders,
  approveManualOrder,
  rejectManualOrder,
  formatCardNumber,
} from './manualPaymentService.js';
import { startTelegramScheduler } from './telegramScheduler.js';
import { startTelegramBotPolling } from './telegramBotCommands.js';
import {
  TelegramTokenError,
  deleteTelegramSecretForUser,
  getTelegramConfigMetadata,
  migrateAllLegacyTelegramTokens,
  migrateUserTelegramToken,
  saveTelegramConfigForUser,
  sendUserTelegramMessage,
} from './telegramTokenService.js';
import {
  GEMINI_MODEL,
  GeminiCallOptions,
  GeminiServiceError,
  generateAdLabWithGemini,
  generateBusinessDiagnosticsWithGemini,
  generateCustomerRepliesWithGemini,
  generateTodayPlanWithGemini,
  validateAdGeneratorInput,
  validateAdLabInput,
  validateBusinessDiagnosticsInput,
  validateCustomerRepliesInput,
  validateTodayNavigatorInput,
} from './geminiService.js';

try {
  process.loadEnvFile('.env.local');
} catch {
  // .env.local is optional; environment variables and .env still apply.
}

dotenv.config();

export interface AppDependencies {
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => any;
  quotaStore?: QuotaStore;
  geminiOptions?: GeminiCallOptions;
}

function handleAiEndpointError(error: any, res: Response, contextLabel: string) {
  if (error instanceof QuotaExceededError) {
    return res.status(429).json({
      success: false,
      error: 'quota_exceeded',
      source: 'error',
      message: error.message,
      details: {
        currentCount: error.currentCount,
        dailyLimit: error.dailyLimit,
        remaining: 0,
        plan: error.plan,
        date: error.date,
      },
    });
  }

  if (error instanceof GeminiServiceError) {
    return res.status(error.statusCode).json({
      success: false,
      error: error.code,
      source: 'error',
      message: error.message,
    });
  }

  const errMsg = error?.message || String(error);
  const errCode = error?.code;
  console.error(`${contextLabel} error [Code ${errCode}]:`, errMsg);

  if (errMsg.includes('Could not load the default credentials')) {
    console.error('[Firebase Admin] Missing server credentials.');
    return res.status(500).json({
      success: false,
      error: 'internal',
      source: 'error',
      message: "Serverda xatolik yuz berdi. Iltimos, keyinroq qayta urinib ko'ring.",
    });
  }

  if (errCode === 7 || errMsg.includes('PERMISSION_DENIED') || errMsg.includes('permission')) {
    console.error(`[Firestore 7 PERMISSION_DENIED] Backend service account lacks database permissions.`);
    return res.status(500).json({
      success: false,
      error: 'permission_denied',
      source: 'error',
      message:
        "Serverda ma'lumotlar bazasiga ulanish huquqi bilan bog'liq xatolik yuz berdi. Iltimos, administratorga murojaat qiling.",
    });
  }

  return res.status(500).json({
    success: false,
    error: 'internal',
    source: 'error',
    message: "Serverda xatolik yuz berdi. Iltimos, keyinroq qayta urinib ko'ring.",
  });
}

function getVerifiedIdentity(req: AuthenticatedRequest): VerifiedIdentity {
  return {
    admin: (req.user as any)?.admin === true,
  };
}

export function createApp(deps?: AppDependencies) {
  const app = express();
  const authGuard = deps?.authMiddleware || requireFirebaseAuth;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers for every API response.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
    next();
  });

  const allowedOrigins = parseCorsOrigins(process.env.CORS_ORIGIN, process.env.NODE_ENV);
  const allowedOriginSet = new Set(allowedOrigins);

  // Reject browser requests from unknown origins early with an explicit JSON
  // error. Requests without an Origin header (curl, server-to-server) are not
  // CORS requests and continue through normal Firebase auth.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = (req.headers.origin || '').trim();
    if (origin && !allowedOriginSet.has(origin)) {
      return res.status(403).json({
        success: false,
        error: 'cors_origin_not_allowed',
        message: "Bu domen backend serveriga murojaat qilishga ruxsatga ega emas.",
      });
    }
    return next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          return callback(null, true);
        }
        return callback(null, allowedOriginSet.has(origin));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
      maxAge: 86400,
    })
  );
  app.use(express.json({ limit: '6mb' }));

  const requireAdminClaim = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.user?.admin !== true) {
      return res.status(403).json({ success: false, error: 'forbidden', message: 'Admin huquqi talab etiladi.' });
    }
    return next();
  };

  const sendManualError = (res: Response, err: any) => {
    if (err instanceof ManualPaymentError) {
      return res.status(err.statusCode).json({ success: false, error: err.code, message: err.message });
    }
    console.error('[ManualPayment] error:', err?.message || err);
    return res.status(500).json({ success: false, error: 'internal', message: "Serverda xatolik yuz berdi." });
  };

  // Rate limits for public callbacks and payment routes.
  const clickPrepareLimiter = createRateLimiter({ windowMs: 60_000, max: 120, keyPrefix: 'click_prepare' });
  const clickCompleteLimiter = createRateLimiter({ windowMs: 60_000, max: 120, keyPrefix: 'click_complete' });
  const clickCreateOrderLimiter = createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'click_create' });
  const manualCreateOrderLimiter = createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'manual_create' });
  const manualReceiptLimiter = createRateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'manual_receipt' });
  const telegramConfigLimiter = createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'telegram_config' });
  const telegramSendLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'telegram_send' });

  const sendTelegramError = (res: Response, err: any) => {
    if (err instanceof TelegramTokenError) {
      return res.status(err.statusCode).json({ success: false, error: err.code, message: err.message });
    }
    console.error('[TelegramConfig] error:', err?.name || 'Error');
    return res.status(500).json({ success: false, error: 'internal', message: "Serverda xatolik yuz berdi." });
  };

  /**
   * Per-user Telegram bot configuration.
   * The bot token is stored server-side only (`telegramSecrets/{uid}`) and is
   * never returned in a response. The user id always comes from the verified
   * Firebase ID token, never from the request body.
   */
  app.get('/api/telegram/config', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    try {
      const config = await getTelegramConfigMetadata(adminDb, userId);
      return res.json({ success: true, config });
    } catch (err) {
      return sendTelegramError(res, err);
    }
  });

  app.post('/api/telegram/config', authGuard, telegramConfigLimiter, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const config = await saveTelegramConfigForUser(adminDb, userId, body);
      return res.json({ success: true, config });
    } catch (err) {
      return sendTelegramError(res, err);
    }
  });

  app.delete('/api/telegram/config', authGuard, telegramConfigLimiter, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    try {
      const config = await deleteTelegramSecretForUser(adminDb, userId);
      return res.json({ success: true, config });
    } catch (err) {
      return sendTelegramError(res, err);
    }
  });

  app.post('/api/telegram/migrate', authGuard, telegramConfigLimiter, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    try {
      const result = await migrateUserTelegramToken(adminDb, userId);
      return res.json({ success: true, ...result });
    } catch (err) {
      return sendTelegramError(res, err);
    }
  });

  app.post('/api/telegram/send', authGuard, telegramSendLimiter, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const result = await sendUserTelegramMessage(adminDb, userId, {
        chatId: body.chatId,
        text: body.text,
      });
      if (!result.success) {
        return res.status(400).json({ success: false, error: 'send_failed', message: result.message || 'Telegram xabari yuborilmadi.' });
      }
      return res.json({ success: true });
    } catch (err) {
      return sendTelegramError(res, err);
    }
  });

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/', (_req: Request, res: Response) => {
    res.status(200).send(`
      <html>
        <head><title>BiznesYordam API</title></head>
        <body style="font-family: sans-serif; padding: 40px; background: #FAF6F0; color: #493329;">
          <h2>BiznesYordam Backend API</h2>
          <p>Xizmat faol ishlamoqda.</p>
        </body>
      </html>
    `);
  });

  /**
   * Click Payment API Routes
   */
  app.post('/api/payment/click/create-order', authGuard, clickCreateOrderLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });

    const { plan } = req.body;
    if (plan !== 'pro' && plan !== 'ultra') {
      return res.status(400).json({ success: false, error: 'invalid_plan' });
    }

    try {
      const order = await createOrder(userId, req.user?.email || null, plan);
      res.json({ success: true, ...order });
    } catch (err: any) {
      console.error('[ClickCreateOrder] error:', err?.message || err);
      res.status(500).json({ success: false, error: 'internal', message: "To'lov buyurtmasini yaratishda xatolik yuz berdi." });
    }
  });

  app.post('/api/payment/click/prepare', clickPrepareLimiter, express.urlencoded({ extended: true }), async (req: Request, res: Response) => {
    const result = await handleClickPrepare(req.body);
    res.json(result);
  });

  app.post('/api/payment/click/complete', clickCompleteLimiter, express.urlencoded({ extended: true }), async (req: Request, res: Response) => {
    if (String(req.body.action) === '2') {
      const result = await handleClickCancel(req.body);
      return res.json(result);
    }
    const result = await handleClickComplete(req.body);
    res.json(result);
  });

  app.get('/api/payment/click/status/:orderId', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    const { orderId } = req.params;
    try {
      const orderRef = adminDb.collection('orders').doc(orderId);
      const snap = await orderRef.get();
      if (!snap.exists || snap.data()?.userId !== userId) {
        return res.status(404).json({ success: false, error: 'not_found' });
      }
      const data = snap.data() as any;
      res.json({ success: true, status: data.status, plan: data.plan });
    } catch {
      res.status(500).json({ success: false, error: 'internal' });
    }
  });

  /**
   * Karta orqali qo'lda to'lov API
   */
  app.get('/api/payment/manual/config', authGuard, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const config = await getManualPaymentConfig();
      res.json({
        success: true,
        cardNumber: formatCardNumber(config.cardNumber),
        cardOwner: config.cardOwner,
        configured: Boolean(config.cardNumber),
        telegramBotUsername: 'Bestouzbbot',
      });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.post('/api/payment/manual/create-order', authGuard, manualCreateOrderLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    const { plan } = req.body || {};
    if (plan !== 'pro' && plan !== 'ultra') {
      return res.status(400).json({ success: false, error: 'invalid_plan', message: "Noto'g'ri tarif tanlandi." });
    }
    try {
      const order = await createManualOrder(userId, req.user?.email || null, plan);
      res.json({
        success: true,
        orderId: order.orderId,
        code: order.code,
        amount: order.amount,
        plan: order.plan,
        cardNumber: formatCardNumber(order.cardNumber),
        cardOwner: order.cardOwner,
      });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.post('/api/payment/manual/receipt', authGuard, manualReceiptLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    const { orderId, note, screenshotDataUrl } = req.body || {};
    if (!orderId || typeof orderId !== 'string') {
      return res.status(400).json({ success: false, error: 'invalid_order', message: 'Buyurtma ID kerak.' });
    }
    try {
      const result = await submitManualReceipt({
        orderId,
        userId,
        note: typeof note === 'string' ? note : '',
        screenshotDataUrl: typeof screenshotDataUrl === 'string' ? screenshotDataUrl : undefined,
      });
      res.json({
        success: true,
        status: result.status,
        telegramSent: result.telegramSent,
        code: result.code,
      });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.get('/api/payment/manual/status/:orderId', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    try {
      const order = await getManualOrderForUser(req.params.orderId, userId);
      if (!order) return res.status(404).json({ success: false, error: 'not_found' });
      res.json({ success: true, status: order.status, plan: order.plan, code: order.code });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  /**
   * Admin: karta to'lovi sozlamalari va buyurtmalarni tasdiqlash
   */
  app.get('/api/admin/payment/manual/config', authGuard, requireAdminClaim, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const config = await getManualPaymentConfig();
      const detected = await detectAdminTelegramChat(req.user!.uid);
      res.json({
        success: true,
        cardNumber: formatCardNumber(config.cardNumber),
        cardOwner: config.cardOwner,
        adminTelegramChatId: config.adminTelegramChatId,
        detectedTelegramChatId: detected?.chatId || '',
        detectedTelegramUsername: detected?.username || '',
        telegramBotConfigured: Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim()),
      });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.post('/api/admin/payment/manual/config', authGuard, requireAdminClaim, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { cardNumber, cardOwner, adminTelegramChatId } = req.body || {};
      const saved = await saveManualPaymentConfig(
        {
          cardNumber: typeof cardNumber === 'string' ? cardNumber : '',
          cardOwner: typeof cardOwner === 'string' ? cardOwner : '',
          adminTelegramChatId: typeof adminTelegramChatId === 'string' ? adminTelegramChatId : '',
        },
        req.user!.uid
      );
      res.json({
        success: true,
        cardNumber: formatCardNumber(saved.cardNumber),
        cardOwner: saved.cardOwner,
        adminTelegramChatId: saved.adminTelegramChatId,
      });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.get('/api/admin/payment/manual/orders', authGuard, requireAdminClaim, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const orders = await listManualOrders();
      res.json({ success: true, orders });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.post('/api/admin/payment/manual/orders/:orderId/approve', authGuard, requireAdminClaim, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await approveManualOrder(req.params.orderId, req.user!.uid);
      res.json({ success: true, ...result });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  app.post('/api/admin/payment/manual/orders/:orderId/reject', authGuard, requireAdminClaim, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await rejectManualOrder(req.params.orderId, req.user!.uid, (req.body || {}).reason);
      res.json({ success: true, ...result });
    } catch (err) {
      return sendManualError(res, err);
    }
  });

  /**
   * Protected AI Route 1: POST /api/generate-ad
   */
  app.post('/api/generate-ad', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'unauthenticated',
        source: 'error',
        message: "Foydalanuvchi identifikatori topilmadi.",
      });
    }

    try {
      const validatedInput = validateAdGeneratorInput(req.body);
      const result = await enforceQuotaAndGenerateAd(userId, validatedInput, {
        quotaStore: deps?.quotaStore,
        geminiOptions: deps?.geminiOptions,
        verifiedIdentity: getVerifiedIdentity(req),
      });
      const { model: usedModel, ...adResult } = result;

      return res.status(200).json({
        success: true,
        source: 'gemini',
        model: usedModel,
        ...adResult,
      });
    } catch (error: any) {
      return handleAiEndpointError(error, res, 'Ad generation');
    }
  });

  /**
   * Protected AI Route 2: POST /api/ai/ad-lab
   */
  app.post('/api/ai/ad-lab', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'unauthenticated',
        source: 'error',
        message: "Foydalanuvchi identifikatori topilmadi.",
      });
    }

    try {
      const validatedInput = validateAdLabInput(req.body);
      const { result, quota } = await executeWithAiQuota(
        userId,
        validatedInput.simulatedTier,
        () => generateAdLabWithGemini(validatedInput, deps?.geminiOptions),
        { quotaStore: deps?.quotaStore, verifiedIdentity: getVerifiedIdentity(req) }
      );

      const { model: usedModel, ...data } = result;
      return res.status(200).json({
        success: true,
        source: 'gemini',
        model: usedModel,
        data,
        ...quota,
      });
    } catch (error: any) {
      return handleAiEndpointError(error, res, 'Ad Lab AI');
    }
  });

  /**
   * Protected AI Route 3: POST /api/ai/customer-replies
   */
  app.post('/api/ai/customer-replies', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'unauthenticated',
        source: 'error',
        message: "Foydalanuvchi identifikatori topilmadi.",
      });
    }

    try {
      const validatedInput = validateCustomerRepliesInput(req.body);
      const { result, quota } = await executeWithAiQuota(
        userId,
        validatedInput.simulatedTier,
        () => generateCustomerRepliesWithGemini(validatedInput, deps?.geminiOptions),
        { quotaStore: deps?.quotaStore, verifiedIdentity: getVerifiedIdentity(req) }
      );

      const { model: usedModel, ...data } = result;
      return res.status(200).json({
        success: true,
        source: 'gemini',
        model: usedModel,
        data,
        ...quota,
      });
    } catch (error: any) {
      return handleAiEndpointError(error, res, 'Customer Replies AI');
    }
  });

  /**
   * Protected AI Route 4: POST /api/ai/business-diagnostics
   */
  app.post('/api/ai/business-diagnostics', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'unauthenticated',
        source: 'error',
        message: "Foydalanuvchi identifikatori topilmadi.",
      });
    }

    try {
      const validatedInput = validateBusinessDiagnosticsInput(req.body);
      const { result, quota } = await executeWithAiQuota(
        userId,
        validatedInput.simulatedTier,
        () => generateBusinessDiagnosticsWithGemini(validatedInput, deps?.geminiOptions),
        { quotaStore: deps?.quotaStore, verifiedIdentity: getVerifiedIdentity(req) }
      );

      const { model: usedModel, ...data } = result;
      return res.status(200).json({
        success: true,
        source: 'gemini',
        model: usedModel,
        data,
        ...quota,
      });
    } catch (error: any) {
      return handleAiEndpointError(error, res, 'Business Diagnostics AI');
    }
  });

  /**
   * Protected AI Route 5: POST /api/ai/today-navigator
   */
  app.post('/api/ai/today-navigator', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'unauthenticated',
        source: 'error',
        message: "Foydalanuvchi identifikatori topilmadi.",
      });
    }

    try {
      const validatedInput = validateTodayNavigatorInput(req.body);
      const { result, quota } = await executeWithAiQuota(
        userId,
        validatedInput.simulatedTier,
        () => generateTodayPlanWithGemini(validatedInput, deps?.geminiOptions),
        { quotaStore: deps?.quotaStore, verifiedIdentity: getVerifiedIdentity(req) }
      );

      const { model: usedModel, ...data } = result;
      return res.status(200).json({
        success: true,
        source: 'gemini',
        model: usedModel,
        data,
        ...quota,
      });
    } catch (error: any) {
      return handleAiEndpointError(error, res, 'Today Navigator AI');
    }
  });

  // Simple in-memory limit for session minting: max 30 requests per user per minute.
  const autocompleteSessionHits = new Map<string, { count: number; resetAt: number }>();
  const AUTOCONNECT_SESSION_LIMIT = 30;
  const AUTOCONNECT_SESSION_WINDOW_MS = 60_000;

  function consumeAutocompleteSessionLimit(uid: string): boolean {
    const nowMs = Date.now();
    if (autocompleteSessionHits.size > 1000) {
      for (const [key, entry] of autocompleteSessionHits) {
        if (entry.resetAt <= nowMs) autocompleteSessionHits.delete(key);
      }
    }
    const entry = autocompleteSessionHits.get(uid);
    if (!entry || entry.resetAt <= nowMs) {
      autocompleteSessionHits.set(uid, { count: 1, resetAt: nowMs + AUTOCONNECT_SESSION_WINDOW_MS });
      return true;
    }
    if (entry.count >= AUTOCONNECT_SESSION_LIMIT) return false;
    entry.count += 1;
    return true;
  }

  /**
   * Protected route: POST /api/autocomplete-session
   * Issues a short-lived Autocomplete browser session. The API key stays on the server.
   */
  app.post('/api/autocomplete-session', authGuard, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'unauthenticated' });
    }

    if (!consumeAutocompleteSessionLimit(uid)) {
      return res.status(429).json({ error: 'rate_limited' });
    }

    const apiKey = (process.env.AUTOCOMPLETE_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({ error: 'not_configured' });
    }

    const configuredOrigin = (
      (process.env.AUTOCOMPLETE_WEBSITE_ORIGIN || '').trim() ||
      (process.env.NODE_ENV !== 'production' ? 'http://localhost:3000' : '')
    ).replace(/\/+$/, '');

    const requestOrigin = (req.headers.origin || '').trim().replace(/\/+$/, '');
    if (!configuredOrigin || requestOrigin !== configuredOrigin) {
      return res.status(403).json({ error: 'forbidden' });
    }

    // Stable opaque user id: never an email or a value from the request body.
    const userId = createHash('sha256').update(uid).digest('hex');
    const startedAt = Date.now();

    try {
      const upstream = await fetch('https://autocomplete.dev/v1/browser-sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: userId, origin: configuredOrigin }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });

      if (upstream.status === 429) {
        const retryAfter = upstream.headers.get('retry-after');
        if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
          res.setHeader('Retry-After', retryAfter.trim());
        }
        return res.status(429).json({ error: 'rate_limited' });
      }

      if (!upstream.ok) {
        console.error(`[AutocompleteSession] Upstream session request failed with status ${upstream.status}`);
        return res.status(502).json({ error: 'upstream_error' });
      }

      const session = (await upstream.json()) as { token?: unknown; expires_at?: unknown; expires_in?: unknown };
      if (
        typeof session?.token !== 'string' ||
        !session.token.trim() ||
        typeof session?.expires_at !== 'number' ||
        !Number.isFinite(session.expires_at) ||
        session.expires_at <= 0
      ) {
        return res.status(502).json({ error: 'upstream_error' });
      }

      const payload: { token: string; expires_at: number; expires_in?: number } = {
        token: session.token,
        expires_at: session.expires_at,
      };
      if (typeof session.expires_in === 'number' && Number.isFinite(session.expires_in) && session.expires_in > 0) {
        const transitSeconds = (Date.now() - startedAt) / 1000;
        payload.expires_in = Math.max(0, Math.floor(session.expires_in - transitSeconds));
      }

      return res.status(200).json(payload);
    } catch (error: any) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        return res.status(504).json({ error: 'upstream_timeout' });
      }
      console.error('[AutocompleteSession] Upstream session request failed:', error?.name || 'Error');
      return res.status(502).json({ error: 'upstream_error' });
    }
  });

  // JSON error handler for malformed or oversized request bodies.
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({
        success: false,
        error: 'invalid_json',
        message: "So'rov matni noto'g'ri JSON formatda.",
      });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        success: false,
        error: 'payload_too_large',
        message: "So'rov hajmi ruxsat etilgan chegaradan katta.",
      });
    }
    console.error('[unhandled error]', err?.message || err);
    return res.status(500).json({
      success: false,
      error: 'internal',
      message: "Serverda xatolik yuz berdi. Iltimos, keyinroq qayta urinib ko'ring.",
    });
  });

  // 404 catch-all handler (registered strictly after /health and all API routes)
  app.use((_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: 'not_found',
      message: 'Endpoint topilmadi.',
    });
  });

  return app;
}

function isDirectEntryInvocation(): boolean {
  if (typeof process === 'undefined' || !Array.isArray(process.argv) || !process.argv[1]) {
    return false;
  }
  try {
    const resolvedEntry = fs.realpathSync(process.argv[1]);
    return import.meta.url === pathToFileURL(resolvedEntry).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

if (isDirectEntryInvocation()) {
  const app = createApp();
  const PORT = process.env.PORT || 10000;
  app.listen(PORT, () => {
    console.log(`[BiznesYordam Backend] Server listening on port ${PORT}`);
    console.log(`[BiznesYordam Backend] Target Firestore: ${NAMED_DATABASE_ID}`);
    console.log(`[BiznesYordam Backend] AI Model: ${GEMINI_MODEL}`);
    startTelegramScheduler();
    startTelegramBotPolling();
    if (String(process.env.TELEGRAM_MIGRATION_DISABLED || '').toLowerCase() !== 'true') {
      setTimeout(() => {
        void migrateAllLegacyTelegramTokens(adminDb).then((res) => {
          if (res.migrated > 0 || res.failed > 0) {
            console.log(`[TelegramMigration] scanned=${res.scanned} migrated=${res.migrated} failed=${res.failed}`);
          }
        });
      }, 5_000);
    }
  });
}
