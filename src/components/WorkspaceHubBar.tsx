import React from 'react';
import { ToolType } from '../types';
import { getWorkspaceForTab } from '../config/workspaces';
import { useAuth } from '../context/AuthContext';
import { useExtraModules, isTabVisible } from '../services/moduleVisibility';

interface WorkspaceHubBarProps {
  activeTab: ToolType;
  setActiveTab: (tab: ToolType) => void;
}

/**
 * One connected workspace bar shown above hub modules.
 * Lets the user jump between related modules with one tap.
 */
export const WorkspaceHubBar: React.FC<WorkspaceHubBarProps> = ({ activeTab, setActiveTab }) => {
  const { currentPlan } = useAuth();
  const enabledExtra = useExtraModules();
  const workspace = getWorkspaceForTab(activeTab);

  if (!workspace) return null;

  const visibleTabs = workspace.tabs.filter((tab) =>
    isTabVisible(tab.id, enabledExtra, currentPlan?.id)
  );

  return (
    <div className="mb-4 sm:mb-6 bg-white border border-[#E0ECE8] rounded-2xl p-3 sm:p-4 shadow-subtle">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 mb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#D7F0E5] text-[#173B35] border border-[#B5E2D1] shrink-0">
              1 tugma · ulangan modullar
            </span>
            <h2 className="text-sm sm:text-base font-extrabold text-[#112521] truncate">{workspace.title}</h2>
          </div>
          <p className="text-[11px] sm:text-xs text-[#52796F] mt-1 line-clamp-1">{workspace.subtitle}</p>
        </div>
        <span className="text-[10px] font-bold text-[#173B35]/60 shrink-0 hidden sm:inline">
          {visibleTabs.length} ta modul
        </span>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 scrollbar-thin -mx-1 px-1">
        {visibleTabs.map((tab, idx) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <React.Fragment key={tab.id}>
              {idx > 0 && (
                <span aria-hidden="true" className="text-[#173B35]/25 text-xs font-bold shrink-0 hidden sm:inline">
                  →
                </span>
              )}
              <button
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all btn-tactile cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#173B35] text-white border-[#173B35] shadow-xs'
                    : 'bg-[#F6F8F7] text-[#112521] border-[#E0ECE8] hover:bg-[#D7F0E5]/40 hover:border-[#B5E2D1]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#F5B85C]' : 'text-[#173B35]'}`} />
                <span>{tab.label}</span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
