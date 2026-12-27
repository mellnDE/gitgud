import { useEffect, useRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { LayoutPreset, ModuleVisibility } from '../../types/git';

interface Props {
  open: boolean;
  onClose: () => void;
}

const MODULE_TOGGLES: Array<{ key: keyof ModuleVisibility; label: string; group: 'tabs' | 'dashboard' }> = [
  { key: 'graph', label: 'Commit Graph', group: 'tabs' },
  { key: 'activity', label: 'Activity Heatmap', group: 'tabs' },
  { key: 'branches', label: 'Branches, Remotes & Tags', group: 'tabs' },
  { key: 'stashes', label: 'Stash Manager', group: 'tabs' },
  { key: 'files', label: 'File History & Blame', group: 'tabs' },
  { key: 'analytics', label: 'Repo Analytics', group: 'tabs' },
  { key: 'commandLog', label: 'Command Log Console', group: 'tabs' },
  { key: 'dashboardHeatmap', label: 'Combined Heatmap Banner', group: 'dashboard' },
  { key: 'dashboardAheadBehind', label: 'Ahead / Behind Badges', group: 'dashboard' },
  { key: 'dashboardQuickActions', label: 'Quick Fetch / Pull / Push', group: 'dashboard' },
  { key: 'dashboardPaths', label: 'Local Folder Paths', group: 'dashboard' },
];

export function CustomizeViewPopover({ open, onClose }: Props) {
  const { settings, selectPreset, toggleVisibility } = useAppStore();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const anchor = ref.current?.closest('.popover-anchor');
      if (anchor && anchor.contains(e.target as Node)) return;
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const presets: Array<{ id: Exclude<LayoutPreset, 'custom'>; label: string }> = [
    { id: 'minimal', label: 'Minimal' },
    { id: 'standard', label: 'Standard' },
    { id: 'power', label: 'Power-User' },
  ];

  return (
    <div ref={ref} className="popover-panel" style={{ width: 310 }}>
      <div className="popover-header">
        <span className="row" style={{ gap: 6 }}>
          <SlidersHorizontal size={13} />
          Customize View
        </span>
        <span className="badge badge-neutral">{settings.layoutPreset}</span>
      </div>
      <div className="popover-body">
        <div className="field-label" style={{ gap: 6 }}>
          <span>Layout Preset</span>
          <div className="segmented" style={{ width: '100%' }}>
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                style={{ flex: 1, justifyContent: 'center' }}
                className={settings.layoutPreset === p.id ? 'active' : ''}
                onClick={() => selectPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sidebar-section-label" style={{ padding: '6px 0 2px' }}>
          <span>Workspace Modules</span>
        </div>
        {MODULE_TOGGLES.filter((m) => m.group === 'tabs').map((item) => {
          const on = settings.visibility[item.key];
          return (
            <div
              key={item.key}
              className="toggle-row"
              onClick={() => toggleVisibility(item.key)}
            >
              <span>{item.label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`Toggle ${item.label}`}
                className={`toggle-switch ${on ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleVisibility(item.key);
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </div>
          );
        })}

        <div className="sidebar-section-label" style={{ padding: '8px 0 2px' }}>
          <span>Dashboard Widgets</span>
        </div>
        {MODULE_TOGGLES.filter((m) => m.group === 'dashboard').map((item) => {
          const on = settings.visibility[item.key];
          return (
            <div
              key={item.key}
              className="toggle-row"
              onClick={() => toggleVisibility(item.key)}
            >
              <span>{item.label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`Toggle ${item.label}`}
                className={`toggle-switch ${on ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleVisibility(item.key);
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
