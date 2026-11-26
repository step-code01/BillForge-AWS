import { createContext, useContext } from "react";
import { PanelLeftOpen } from "lucide-react";

interface SidebarContextValue {
  collapsed: boolean;
  toggle: () => void;
}

export const SidebarContext = createContext<SidebarContextValue>({
  collapsed: false,
  toggle: () => {},
});

export function useSidebar(): SidebarContextValue {
  return useContext(SidebarContext);
}

export function SidebarReopenButton() {
  const { collapsed, toggle } = useSidebar();
  if (!collapsed) return null;
  return (
    <button
      type="button"
      className="btn btn-xs sidebar-reopen-btn"
      aria-label="Open sidebar"
      title="Open sidebar"
      onClick={toggle}
    >
      <PanelLeftOpen size={14} aria-hidden="true" />
    </button>
  );
}
