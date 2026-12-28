import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RepoImport } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import { AddRepoModal } from './AddRepoModal';

const bridge = vi.hoisted(() => ({
  receive: undefined as ((request: RepoImport) => void) | undefined,
}));

vi.mock('../../lib/tauri', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../lib/tauri')>();
  return {
    ...original,
    api: {
      ...original.api,
      cloneRepository: vi.fn(),
    },
    subscribeRepoImports: async (receive: (request: RepoImport) => void, signal: AbortSignal) => {
      if (!signal.aborted) bridge.receive = receive;
      return () => {
        if (bridge.receive === receive) bridge.receive = undefined;
      };
    },
  };
});

const importRequest = {
  fetchUrl: 'https://forge.example/gitea/team/my-repo.git',
  pushUrl: 'ssh://git@git.example:2222/team/my-repo.git',
  homeDir: '/home/dev',
};

function openImport(request: RepoImport = importRequest) {
  act(() => bridge.receive?.(request));
}

describe('browser repository import', () => {
  beforeEach(() => {
    localStorage.clear();
    useAppStore.setState({ addRepoModalOpen: false, addRepoInitialTab: 'local', repos: [] });
    vi.mocked(api.cloneRepository).mockReset();
  });

  afterEach(cleanup);

  it('prefills the dialog and lets the user cancel without cloning', async () => {
    render(<StrictMode><AddRepoModal /></StrictMode>);
    openImport();

    expect(await screen.findByDisplayValue(importRequest.fetchUrl)).toBeTruthy();
    expect(screen.getByDisplayValue(importRequest.pushUrl)).toBeTruthy();
    expect(screen.getByDisplayValue('/home/dev/my-repo')).toBeTruthy();
    expect(api.cloneRepository).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close Add Repository' }));
    expect(screen.queryByText('Add Repository')).toBeNull();
    expect(api.cloneRepository).not.toHaveBeenCalled();
  });

  it('uses the edited destination and both URLs only on confirmation', async () => {
    vi.mocked(api.cloneRepository).mockRejectedValueOnce(new Error('test response'));
    localStorage.setItem('gitgud:last-clone-parent', '/home/dev/projects');
    render(<AddRepoModal />);
    openImport();

    fireEvent.change(await screen.findByDisplayValue('/home/dev/projects/my-repo'), {
      target: { value: '/home/dev/another clone' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clone & Track' }));
    await waitFor(() => {
      expect(api.cloneRepository).toHaveBeenCalledWith(
        importRequest.fetchUrl,
        '/home/dev/another clone',
        undefined,
        importRequest.pushUrl,
      );
    });
  });
});
