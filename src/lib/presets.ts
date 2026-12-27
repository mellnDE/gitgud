import { LayoutPreset, ModuleVisibility } from '../types/git';

export const PRESET_VISIBILITY: Record<Exclude<LayoutPreset, 'custom'>, ModuleVisibility> = {
  minimal: {
    graph: false,
    activity: false,
    branches: true,
    stashes: false,
    files: false,
    analytics: false,
    commandLog: false,
    dashboardHeatmap: false,
    dashboardAheadBehind: true,
    dashboardQuickActions: true,
    dashboardPaths: false,
  },
  standard: {
    graph: true,
    activity: true,
    branches: true,
    stashes: true,
    files: false,
    analytics: false,
    commandLog: true,
    dashboardHeatmap: true,
    dashboardAheadBehind: true,
    dashboardQuickActions: true,
    dashboardPaths: true,
  },
  power: {
    graph: true,
    activity: true,
    branches: true,
    stashes: true,
    files: true,
    analytics: true,
    commandLog: true,
    dashboardHeatmap: true,
    dashboardAheadBehind: true,
    dashboardQuickActions: true,
    dashboardPaths: true,
  },
};

export function visibilityEquals(a: ModuleVisibility, b: ModuleVisibility): boolean {
  return (Object.keys(a) as Array<keyof ModuleVisibility>).every((k) => a[k] === b[k]);
}

export function detectPreset(visibility: ModuleVisibility): LayoutPreset {
  if (visibilityEquals(visibility, PRESET_VISIBILITY.minimal)) return 'minimal';
  if (visibilityEquals(visibility, PRESET_VISIBILITY.standard)) return 'standard';
  if (visibilityEquals(visibility, PRESET_VISIBILITY.power)) return 'power';
  return 'custom';
}

export function applyPreset(preset: Exclude<LayoutPreset, 'custom'>): ModuleVisibility {
  return { ...PRESET_VISIBILITY[preset] };
}
