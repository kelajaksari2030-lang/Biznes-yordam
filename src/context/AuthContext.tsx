import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { User, signOut as fbSignOut, onAuthStateChanged, browserPopupRedirectResolver } from 'firebase/auth';
import { auth, googleProvider, isConfigured, checkFirebaseStatus, FirebaseConfigStatus } from '../services/firebase';
import {
  completeGoogleRedirectSignIn,
  createGoogleSignInCoordinator,
  mapGoogleAuthError,
  isInAppBrowser,
  rememberLoginReturnTarget,
  restoreLoginReturnTarget,
} from '../services/googleAuth';
import { syncUserProfile, getTodayAdUsage } from '../services/firestore';
import { PlanEntitlements, isAdminUser, SimulatedTier } from '../config/plans';
import { UserProfile, DailyUsageDoc } from '../types/firestore';
import { resolveEffectivePlan } from '../utils/subscriptionAuthorization';
import { clearAllUserBusinessCaches, clearLegacyUnscopedCaches } from '../utils/userCache';
import { getTodayTashkentDateKey } from '../utils/tashkentDate';

interface AuthContextType {
  user: User | null;
  userProfile: UserProfile | null;
  dailyUsage: DailyUsageDoc | null;
  loading: boolean;
  isSigningIn: boolean;
  isConfigured: boolean;
  configStatus: FirebaseConfigStatus;
  currentPlan: PlanEntitlements;
  simulatedTier: SimulatedTier;
  setSimulatedTier: (tier: SimulatedTier) => void;
  isPro: boolean;
  isUltra: boolean;
  isAdmin: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;

  updateDailyUsageCount: (count: number) => void;
  refreshProfileAndUsage: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [dailyUsage, setDailyUsage] = useState<DailyUsageDoc | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  // Sign-in progress is kept separate from the initial bootstrap loader.
  // Using `loading` here unmounted the landing page and hid auth errors.
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAdminClaim, setIsAdminClaim] = useState<boolean>(false);
  const lastUidRef = useRef<string | null>(null);
  const signInCoordinatorRef = useRef<ReturnType<typeof createGoogleSignInCoordinator> | null>(null);

  const [simulatedTier, setSimulatedTierState] = useState<SimulatedTier>(() => {
    try {
      const stored = sessionStorage.getItem('biznes_admin_simulated_tier');
      if (stored === 'free' || stored === 'pro' || stored === 'ultra' || stored === 'admin') {
        return stored;
      }
    } catch {
      // ignore
    }
    return 'admin';
  });

  const setSimulatedTier = useCallback((tier: SimulatedTier) => {
    setSimulatedTierState(tier);
    try {
      sessionStorage.setItem('biznes_admin_simulated_tier', tier);
    } catch {
      // ignore
    }
  }, []);

  const configStatus = checkFirebaseStatus();

  // True admin identity derived strictly from the Firebase ID token custom claim
  const isAdmin = isAdminClaim;

  // Authoritatively derive current/effective plan.
  // Non-admin users are strictly locked to Firestore profile and must pass the
  // same active + future expiry check as the backend; otherwise they resolve to Free.
  // Verified Admin can test Free/Pro/Ultra UI & limit states via simulatedTier without changing Firestore data.
  const currentPlan: PlanEntitlements = resolveEffectivePlan(userProfile, {
    isAdmin,
    simulatedTier,
  });

  const isPro = currentPlan.id === 'pro' || currentPlan.id === 'ultra' || currentPlan.id === 'admin';
  const isUltra = currentPlan.id === 'ultra' || currentPlan.id === 'admin';

  const loadUserData = useCallback(async (firebaseUser: User) => {
    try {
      const profile = await syncUserProfile(firebaseUser);
      setUserProfile(profile);

      const usage = await getTodayAdUsage(firebaseUser.uid);
      setDailyUsage(usage);
    } catch (err) {
      console.error('Failed to sync profile or usage:', err);
    }
  }, []);

  const refreshProfileAndUsage = useCallback(async () => {
    if (!user) return;
    await loadUserData(user);
  }, [user, loadUserData]);

  useEffect(() => {
    clearLegacyUnscopedCaches();

    if (!isConfigured || !auth) {
      setLoading(false);
      return;
    }

    let active = true;
    let authSettled = false;
    let redirectSettled = false;

    const finishLoadingIfReady = () => {
      if (active && authSettled && redirectSettled) {
        setLoading(false);
      }
    };

    // Process a returning signInWithRedirect result and restore the previous app page.
    completeGoogleRedirectSignIn({
      auth,
      resolver: browserPopupRedirectResolver,
      restoreReturnPath: () => restoreLoginReturnTarget(),
    })
      .catch((error) => {
        console.error('Google redirect sign-in error:', error);
        if (active) setAuthError(mapGoogleAuthError(error));
      })
      .finally(() => {
        redirectSettled = true;
        finishLoadingIfReady();
      });

    const unsubscribe = onAuthStateChanged(
      auth,
      async (currentUser) => {
        const nextUid = currentUser?.uid || null;
        if (lastUidRef.current && lastUidRef.current !== nextUid) {
          clearAllUserBusinessCaches();
        }
        lastUidRef.current = nextUid;

        setUser(currentUser);
        if (currentUser) {
          try {
            // Force refresh so a newly granted admin claim applies without re-login.
            const tokenResult = await currentUser.getIdTokenResult(true);
            // Ignore a stale result if the user changed during the refresh.
            if (auth?.currentUser?.uid === currentUser.uid) {
              setIsAdminClaim(isAdminUser(tokenResult.claims));
            }
          } catch (err) {
            console.error('Failed to read admin claim:', err);
            if (auth?.currentUser?.uid === currentUser.uid) {
              setIsAdminClaim(false);
            }
          }
          await loadUserData(currentUser);
        } else {
          setIsAdminClaim(false);
          setUserProfile(null);
          setDailyUsage(null);
        }
        authSettled = true;
        finishLoadingIfReady();
      },
      (error) => {
        console.error('Firebase Auth state error:', error);
        setAuthError(mapGoogleAuthError(error));
        authSettled = true;
        redirectSettled = true;
        finishLoadingIfReady();
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadUserData]);

  const signInWithGoogle = async () => {
    setAuthError(null);

    if (!isConfigured || !auth || !googleProvider) {
      setAuthError(
        'Firebase konfiguratsiyasi to\'liq emas. Google orqali kirish uchun Firebase loyihasi talab etiladi.'
      );
      return;
    }

    // Google blocks OAuth inside embedded webviews (Telegram, Instagram, etc.).
    // Show a clear message instead of opening a blank page and returning silently.
    if (isInAppBrowser()) {
      setAuthError(
        "Google orqali kirish ichki brauzerda (Telegram, Instagram va h.k.) ishlamaydi. Sahifani Chrome yoki Safari brauzerida oching yoki ilova menyusidan 'Brauzerda ochish'ni tanlang."
      );
      return;
    }

    if (!signInCoordinatorRef.current) {
      signInCoordinatorRef.current = createGoogleSignInCoordinator({
        auth,
        provider: googleProvider,
        resolver: browserPopupRedirectResolver,
        rememberReturnPath: () => rememberLoginReturnTarget(),
      });
    }

    try {
      setIsSigningIn(true);
      await signInCoordinatorRef.current.signIn();
      // Popup flow: onAuthStateChanged handles user state & profile sync.
      // Redirect flow: page navigates away and the redirect result is handled on return.
    } catch (error: any) {
      console.error('Google Sign-in error:', error);
      setAuthError(mapGoogleAuthError(error));
    } finally {
      setIsSigningIn(false);
    }
  };

  const signOutUser = async () => {
    clearAllUserBusinessCaches();
    lastUidRef.current = null;

    setIsAdminClaim(false);

    if (!auth) {
      setUser(null);
      setUserProfile(null);
      setDailyUsage(null);
      return;
    }

    try {
      setLoading(true);
      await fbSignOut(auth);
      setUser(null);
      setUserProfile(null);
      setDailyUsage(null);
    } catch (error: any) {
      console.error('Sign out error:', error);
      setAuthError(error?.message || 'Chiqishda xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  const updateDailyUsageCount = useCallback((count: number) => {
    setDailyUsage((prev) => {
      const nowIso = new Date().toISOString();
      const dateKey = getTodayTashkentDateKey();
      if (!prev) {
        return {
          id: dateKey,
          userId: user?.uid || '',
          date: dateKey,
          adCount: count,
          lastGeneratedAt: nowIso,
        };
      }
      return {
        ...prev,
        adCount: count,
        lastGeneratedAt: nowIso,
      };
    });
  }, [user]);



  const clearAuthError = () => setAuthError(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        dailyUsage,
        loading,
        isSigningIn,
        isConfigured,
        configStatus,
        currentPlan,
        simulatedTier,
        setSimulatedTier,
        isPro,
        isUltra,
        isAdmin,
        authError,
        signInWithGoogle,
        signOutUser,
        clearAuthError,

        updateDailyUsageCount,
        refreshProfileAndUsage,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
