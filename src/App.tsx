/**
 * BiznesYordam - Main Application Root
 * Responsive, clean SaaS tool suite for Uzbek small businesses
 * Firebase Authentication & Account/Plan Entitlements Integration
 * Professional S+ Architecture with Left Sidebar & Mobile Drawer
 */

import React, { useState, useEffect, lazy, Suspense } from 'react';
import { ToolType } from './types';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { HomeDashboard } from './components/HomeDashboard';
import { AdGenerator } from './components/AdGenerator';
import { ProfitCalculator } from './components/ProfitCalculator';
import { CustomerReplies } from './components/CustomerReplies';
import { BusinessDiagnostics } from './components/BusinessDiagnostics';
import { AdLab } from './components/AdLab';
import { TodayNavigator } from './components/TodayNavigator';
import { Footer } from './components/Footer';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DiagnosticProvider } from './context/DiagnosticContext';
import { DiagnosticPanel } from './components/DiagnosticPanel';
import { SignInScreen } from './components/SignInScreen';
// Landing page (with Three.js 3D hero) is loaded on demand to keep the app bundle small.
const PublicLandingPage = lazy(() =>
  import('./components/PublicLandingPage').then((m) => ({ default: m.PublicLandingPage }))
);
import { AccountStatusModal } from './components/AccountStatusModal';
import { PricingModal } from './components/PricingModal';
import { BusinessProfileModal } from './components/BusinessProfileModal';
import { CrmModule } from './components/CrmModule';
import { DebtsModule } from './components/DebtsModule';
import { InventoryModule } from './components/InventoryModule';
import { OrdersModule } from './components/OrdersModule';
import { FinanceModule } from './components/FinanceModule';
import { BusinessForecastModule } from './components/BusinessForecastModule';
import { SuppliersModule } from './components/SuppliersModule';
import { StaffModule } from './components/StaffModule';
import { LoyaltyModule } from './components/LoyaltyModule';
import { MultiBranchModule } from './components/MultiBranchModule';
import { BarcodePrinterModule } from './components/BarcodePrinterModule';
import { SettingsPage } from './components/SettingsPage';
import { BestoLoader } from './components/BestoLoader';
import { SystemResetModal } from './components/SystemResetModal';
import { WorkspaceHubBar } from './components/WorkspaceHubBar';
import { useScrollReveal } from './hooks/useScrollReveal';
import { syncExtraModulesFromProfile } from './services/moduleVisibility';

const VALID_TABS: ToolType[] = [
  'home',
  'ad-generator',
  'ad-lab',
  'profit-calculator',
  'reply-templates',
  'business-diagnostics',
  'today-navigator',
  'crm',
  'inventory',
  'orders',
  'debts',
  'finance',
  'business-forecast',
  'suppliers',
  'staff',
  'loyalty',
  'multi-branch',
  'barcode-print',
  'settings',
];

function AppContent() {
  const { user, loading } = useAuth();

  const [activeTab, setActiveTab] = useState<ToolType>(() => {
    // Check URL hash or default to home
    const hash = window.location.hash.replace('#', '') as ToolType;
    if (VALID_TABS.includes(hash)) {
      return hash;
    }
    return 'home';
  });

  // Re-observe and trigger scroll-reveal animations across authenticated routes
  useScrollReveal([activeTab, user?.uid]);

  // Load the user's enabled extra modules (Settings → Qo'shimcha modullar)
  useEffect(() => {
    void syncExtraModulesFromProfile(user?.uid || '');
  }, [user?.uid]);

  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [isBusinessProfileOpen, setIsBusinessProfileOpen] = useState(false);
  const [isResetOpen, setIsResetOpen] = useState(false);

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('biznes_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleSidebar = (collapsed: boolean) => {
    setIsSidebarCollapsed(collapsed);
    try {
      localStorage.setItem('biznes_sidebar_collapsed', String(collapsed));
    } catch {
      // Ignore
    }
  };

  const handleTabChange = (tab: ToolType) => {
    setActiveTab(tab);
    window.location.hash = tab;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#', '') as ToolType;
      if (VALID_TABS.includes(hash)) {
        setActiveTab(hash);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Premium loading screen when checking auth state
  if (loading) {
    return <BestoLoader variant="light" message="BESTO yuklanmoqda..." />;
  }

  // Public marketing website for visitors; authenticated workspace once signed in
  if (!user) {
    return (
      <Suspense
        fallback={<BestoLoader variant="dark" message="BESTO yuklanmoqda..." />}
      >
        <PublicLandingPage />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#112521] flex flex-col lg:flex-row font-sans">
      <DiagnosticPanel />

      {/* 1. Left Sidebar for Desktop and Tablet */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        onOpenAccount={() => setIsAccountOpen(true)}
        onOpenPricing={() => setIsPricingOpen(true)}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={handleToggleSidebar}
        onOpenReset={() => setIsResetOpen(true)}
      />

      {/* 2. Main Content Area & Top Header */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopHeader
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          onOpenAccount={() => setIsAccountOpen(true)}
          onOpenPricing={() => setIsPricingOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={() => handleToggleSidebar(!isSidebarCollapsed)}
          onOpenReset={() => setIsResetOpen(true)}
        />

        <main className="flex-1 px-3.5 sm:px-6 lg:px-8 py-4 sm:py-8 max-w-7xl w-full mx-auto">
          <WorkspaceHubBar activeTab={activeTab} setActiveTab={handleTabChange} />
          {activeTab === 'home' && (
            <HomeDashboard 
              setActiveTab={handleTabChange} 
              onOpenPricing={() => setIsPricingOpen(true)} 
            />
          )}
          {activeTab === 'ad-generator' && <AdGenerator />}
          {activeTab === 'ad-lab' && <AdLab />}
          {activeTab === 'profit-calculator' && <ProfitCalculator />}
          {activeTab === 'reply-templates' && <CustomerReplies />}
          {activeTab === 'business-diagnostics' && (
            <BusinessDiagnostics onOpenBusinessProfile={() => setIsBusinessProfileOpen(true)} />
          )}
          {activeTab === 'today-navigator' && <TodayNavigator />}
          {activeTab === 'crm' && <CrmModule />}
          {activeTab === 'inventory' && <InventoryModule />}
          {activeTab === 'orders' && <OrdersModule />}
          {activeTab === 'debts' && <DebtsModule />}
          {activeTab === 'finance' && <FinanceModule />}
          {activeTab === 'suppliers' && <SuppliersModule />}
          {activeTab === 'staff' && <StaffModule />}
          {activeTab === 'loyalty' && <LoyaltyModule />}
          {activeTab === 'multi-branch' && <MultiBranchModule />}
          {activeTab === 'barcode-print' && <BarcodePrinterModule />}
          {activeTab === 'settings' && (
            <SettingsPage
              onOpenPricing={() => setIsPricingOpen(true)}
              onOpenBusinessProfile={() => setIsBusinessProfileOpen(true)}
              onOpenReset={() => setIsResetOpen(true)}
            />
          )}
          {activeTab === 'business-forecast' && (
            <BusinessForecastModule
              onOpenPricing={() => setIsPricingOpen(true)}
              setActiveTab={handleTabChange}
            />
          )}
        </main>

        <Footer setActiveTab={handleTabChange} />
      </div>

      {/* Account Status Modal */}
      <AccountStatusModal 
        isOpen={isAccountOpen} 
        onClose={() => setIsAccountOpen(false)}
        onOpenPricing={() => setIsPricingOpen(true)}
        onOpenBusinessProfile={() => setIsBusinessProfileOpen(true)}
      />

      {/* Pricing & Entitlements Modal */}
      <PricingModal 
        isOpen={isPricingOpen} 
        onClose={() => setIsPricingOpen(false)} 
      />

      {/* Unified Business Profile Modal */}
      <BusinessProfileModal
        isOpen={isBusinessProfileOpen}
        onClose={() => setIsBusinessProfileOpen(false)}
      />

      {/* System memory reset (start from scratch) modal */}
      <SystemResetModal
        isOpen={isResetOpen}
        onClose={() => setIsResetOpen(false)}
        userId={user?.uid || ''}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <DiagnosticProvider>
        <AppContent />
      </DiagnosticProvider>
    </AuthProvider>
  );
}
