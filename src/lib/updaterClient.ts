import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { api, isTauri } from './tauri';
import type { UpdateCheckResult, UpdateProgressEvent } from '../types/git';

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'installing' | 'restarting';
export type UpdateChannel = 'stable' | 'canary';

export async function checkForAppUpdates(includeCanary: boolean): Promise<UpdateCheckResult> {
  return api.checkForUpdates(includeCanary);
}

export async function downloadAndInstallChannelUpdate(
  channel: UpdateChannel,
  onProgress: (percent: number | null, phase: Exclude<UpdatePhase, 'idle' | 'checking'>) => void,
): Promise<void> {
  if (!isTauri()) {
    for (let pct = 0; pct <= 100; pct += 25) {
      onProgress(pct, 'downloading');
      await new Promise((r) => setTimeout(r, 120));
    }
    onProgress(100, 'installing');
    await new Promise((r) => setTimeout(r, 180));
    onProgress(100, 'restarting');
    await new Promise((r) => setTimeout(r, 180));
    return;
  }

  let unlisten: UnlistenFn | undefined;
  try {
    unlisten = await listen<UpdateProgressEvent>('update-progress', (event) => {
      if (event.payload.channel !== channel) return;
      const phase =
        event.payload.phase === 'installing' || event.payload.phase === 'restarting'
          ? event.payload.phase
          : 'downloading';
      onProgress(event.payload.percent, phase);
    });
    await api.installChannelUpdate(channel);
  } finally {
    unlisten?.();
  }
}
