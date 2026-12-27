import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderGit2, LayoutGrid, Plus, RefreshCw, Search, SlidersHorizontal, Sun } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  icon: typeof Search;
  run: () => void;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    repos,
    selectRepo,
    setActiveTab,
    selectPreset,
    openAddRepoModal,
    setSettingsModalOpen,
    cycleTheme,
    fetchAll,
    activeRepoId,
    setConsoleOpen,
    consoleOpen,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setSelected(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [commandPaletteOpen]);

  const actions = useMemo<PaletteAction[]>(() => {
    const items: PaletteAction[] = [
      {
        id: 'dashboard',
        label: 'Go to Projects Dashboard',
        hint: 'View',
        icon: LayoutGrid,
        run: () => selectRepo(null),
      },
      {
        id: 'add-repo',
        label: 'Add Repository (Local / Scan / Clone / Init)',
        hint: 'Action',
        icon: Plus,
        run: () => openAddRepoModal('local'),
      },
      {
        id: 'fetch-all',
        label: 'Fetch All Tracked Repositories',
        hint: 'Git',
        icon: RefreshCw,
        run: () => fetchAll(),
      },
      {
        id: 'preset-minimal',
        label: 'Layout Preset: Minimal',
        hint: 'Customize',
        icon: SlidersHorizontal,
        run: () => selectPreset('minimal'),
      },
      {
        id: 'preset-standard',
        label: 'Layout Preset: Standard',
        hint: 'Customize',
        icon: SlidersHorizontal,
        run: () => selectPreset('standard'),
      },
      {
        id: 'preset-power',
        label: 'Layout Preset: Power-User (All 9 Modules)',
        hint: 'Customize',
        icon: SlidersHorizontal,
        run: () => selectPreset('power'),
      },
      {
        id: 'theme',
        label: 'Cycle Theme (Dark / Light / System)',
        hint: 'Appearance',
        icon: Sun,
        run: () => cycleTheme(),
      },
      {
        id: 'console',
        label: consoleOpen ? 'Hide Command Log Console' : 'Show Command Log Console',
        hint: '⌘`',
        icon: SlidersHorizontal,
        run: () => setConsoleOpen(!consoleOpen),
      },
      {
        id: 'settings',
        label: 'Open Settings',
        hint: 'App',
        icon: SlidersHorizontal,
        run: () => setSettingsModalOpen(true),
      },
    ];

    if (activeRepoId) {
      (['changes', 'graph', 'activity', 'branches', 'stashes', 'files', 'analytics'] as const).forEach(
        (tab) => {
          items.push({
            id: `tab-${tab}`,
            label: `Open tab: ${tab.charAt(0).toUpperCase() + tab.slice(1)}`,
            hint: 'Tab',
            icon: FolderGit2,
            run: () => setActiveTab(tab),
          });
        },
      );
    }

    repos.forEach((r) => {
      items.push({
        id: `repo-${r.id}`,
        label: `Open repository: ${r.name}`,
        hint: r.path,
        icon: FolderGit2,
        run: () => selectRepo(r.id),
      });
    });

    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => i.label.toLowerCase().includes(q) || i.hint.toLowerCase().includes(q)) : items;
  }, [
    repos,
    query,
    activeRepoId,
    consoleOpen,
    selectRepo,
    setActiveTab,
    selectPreset,
    openAddRepoModal,
    setSettingsModalOpen,
    cycleTheme,
    fetchAll,
    setConsoleOpen,
  ]);

  if (!commandPaletteOpen) return null;

  const exec = (item: PaletteAction) => {
    setCommandPaletteOpen(false);
    item.run();
  };

  return (
    <div className="modal-backdrop" onClick={() => setCommandPaletteOpen(false)}>
      <div className="palette-card" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input-wrap">
          <Search size={16} className="muted" />
          <input
            ref={inputRef}
            placeholder="Jump to repository, tab, preset, or action…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCommandPaletteOpen(false);
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelected((s) => Math.min(s + 1, actions.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelected((s) => Math.max(s - 1, 0));
              }
              if (e.key === 'Enter' && actions[selected]) {
                exec(actions[selected]);
              }
            }}
          />
          <span className="kbd">ESC</span>
        </div>
        <div className="palette-list">
          {actions.map((item, idx) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`palette-item ${idx === selected ? 'selected' : ''}`}
                onMouseEnter={() => setSelected(idx)}
                onClick={() => exec(item)}
              >
                <span className="row" style={{ gap: 8, minWidth: 0 }}>
                  <Icon size={14} />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="muted mono truncate" style={{ fontSize: 11, maxWidth: 160 }}>
                  {item.hint}
                </span>
              </button>
            );
          })}
          {actions.length === 0 && (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
              No matching commands
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
