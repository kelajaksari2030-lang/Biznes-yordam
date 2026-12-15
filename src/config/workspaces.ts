/**
 * BESTO — Connected Workspace Hubs
 * Groups related modules into one-button workspaces so users do not
 * have to search through a long list of separate modules.
 */

import {
  Package,
  ShoppingBag,
  Truck,
  Barcode,
  GitFork,
  ReceiptText,
  Calculator,
  Users,
  Gift,
  MessageSquare,
  HandCoins,
  FlaskConical,
  FileText,
  Sparkles,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { ToolType } from '../types';

export interface WorkspaceTabDef {
  id: ToolType;
  label: string;
  icon: LucideIcon;
}

export interface WorkspaceDef {
  id: 'sales' | 'finance' | 'customers' | 'ai';
  title: string;
  subtitle: string;
  defaultTab: ToolType;
  tabs: WorkspaceTabDef[];
}

export const WORKSPACES: WorkspaceDef[] = [
  {
    id: 'sales',
    title: 'Savdo & Ombor',
    subtitle: "Tovar qoldig'i, buyurtmalar, xaridlar, filiallar va shtrix-kod — bitta zanjirda",
    defaultTab: 'orders',
    tabs: [
      { id: 'inventory', label: 'Ombor', icon: Package },
      { id: 'orders', label: 'Buyurtmalar', icon: ShoppingBag },
      { id: 'suppliers', label: "Ta'minotchilar", icon: Truck },
      { id: 'barcode-print', label: 'Shtrix-kod', icon: Barcode },
      { id: 'multi-branch', label: 'Filiallar', icon: GitFork },
    ],
  },
  {
    id: 'finance',
    title: 'Moliya & Jamoa',
    subtitle: "Kassa, foyda hisobi, xodimlar va keshbek — bir joyda ulangan",
    defaultTab: 'finance',
    tabs: [
      { id: 'finance', label: 'Moliya', icon: ReceiptText },
      { id: 'profit-calculator', label: 'Foyda kalkulyatori', icon: Calculator },
      { id: 'staff', label: 'Xodimlar', icon: Users },
      { id: 'loyalty', label: 'Keshbek', icon: Gift },
    ],
  },
  {
    id: 'customers',
    title: 'Mijozlar',
    subtitle: "CRM bazasi, qarz daftari va mijozlarga tezkor javob shablonlari",
    defaultTab: 'crm',
    tabs: [
      { id: 'crm', label: 'CRM bazasi', icon: Users },
      { id: 'debts', label: 'Qarz daftari', icon: HandCoins },
      { id: 'reply-templates', label: 'Javoblar', icon: MessageSquare },
    ],
  },
  {
    id: 'ai',
    title: 'Marketing & AI',
    subtitle: "Reklama, diagnostika va prognoz — AI yordamchilar to'plami",
    defaultTab: 'ad-lab',
    tabs: [
      { id: 'ad-lab', label: 'Reklama labi', icon: FlaskConical },
      { id: 'ad-generator', label: 'Reklama matnlari', icon: FileText },
      { id: 'business-diagnostics', label: 'AI Diagnostika', icon: Sparkles },
      { id: 'business-forecast', label: 'Prognoz', icon: TrendingUp },
    ],
  },
];

export function getWorkspaceForTab(tab: ToolType): WorkspaceDef | null {
  return WORKSPACES.find((w) => w.tabs.some((t) => t.id === tab)) || null;
}
