import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { api, isTauri } from './tauri';
import type { UpdateInfo } from '../types/git';

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'installing' | 'restarting';

let pendingUpdate: Update | null = null;

export async function checkForAppUpdate(): Promise<UpdateInfo> {
  if (!isTauri()) {
    return api.checkForUpdates();
  }

  try {
    const update = await check();
    if (update) {
      pendingUpdate = update;
      return {
        currentVersion: update.currentVersion,
        latestVersion: update.version,
        hasUpdate: true,
        releaseUrl: `https://github.com/mellnDE/gitgud/releases/tag/v${update.version}`,
        releaseNotes: update.body ?? '',
        canInstallInApp: true,
      };
    }

    pendingUpdate = null;
    const fallback = await api.checkForUpdates().catch(() => null);
    if (fallback) {
      return { ...fallback, hasUpdate: false, canInstallInApp: false };
    }
    return {
      currentVersion: '0.1.3',
      latestVersion: '0.1.3',
      hasUpdate: false,
      releaseUrl: 'https://github.com/mellnDE/gitgud/releases',
      releaseNotes: '',
      canInstallInApp: false,
    };
  } catch {
    // Graceful fallback when running from a package format without in-app updater support (e.g. .deb/.rpm),
    // or if latest.json is temporarily unavailable.
    pendingUpdate = null;
    const fallback = await api.checkForUpdates();
    return { ...fallback, canInstallInApp: false };
  }
}

export async function downloadAndInstallUpdate(
  onProgress: (percent: number | null, phase: Exclude<UpdatePhase, 'idle' | 'checking'>) => void,
): Promise<void> {
  if (!isTauri()) {
    for (let pct = 0; pct <= 100; pct += 25) {
      onProgress(pct, 'downloading');
      await new Promise((r) => setTimeout(r, 140));
    }
    onProgress(100, 'installing');
    await new Promise((r) => setTimeout(r, 200));
    onProgress(100, 'restarting');
    await new Promise((r) => setTimeout(r, 200));
    return;
  }

  if (!pendingUpdate) {
    throw new Error('No downloadable update package is cached. Click Check Now and try again.');
  }

  let total = 0;
  let downloaded = 0;

  await pendingUpdate.downloadAndInstall((event) => {
    switch (event.event) {
      case 'Started':
        total = event.data.contentLength ?? 0;
        downloaded = 0;
        onProgress(0, 'downloading');
        break;
      case 'Progress':
        downloaded += event.data.chunkLength;
        onProgress(
          total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null,
          'downloading',
        );
        break;
      case 'Finished':
        onProgress(100, 'installing');
        break;
    }
  });

  onProgress(100, 'restarting');
  await relaunch();
}
