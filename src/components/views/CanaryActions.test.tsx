import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import { ConfirmModal } from '../modals/ConfirmModal';
import { ResetModal } from '../modals/ResetModal';
import { ChangesView } from './ChangesView';
import { WorktreePanel } from './BranchTools';

const repoId = 'test-repo';
const target = '0'.repeat(40);
const undo = { branch: 'dev', head: '1'.repeat(40), target, subject: 'Initial commit', published: true };

describe('Canary Git confirmations', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeRepoId: repoId,
      busyAction: null,
      workingTree: null,
      confirmRequest: null,
      toasts: [],
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the undo target and published warning without running a reset on Cancel', async () => {
    vi.spyOn(api, 'undoLastCommitInfo').mockResolvedValue(undo);
    const apply = vi.spyOn(api, 'undoLastCommit').mockResolvedValue(undefined);
    render(<><ChangesView /><ConfirmModal /></>);

    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Commit' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Undo Last Commit?' }));
    expect(dialog.getByText(/Branch: dev/)).toBeTruthy();
    expect(dialog.getByText(new RegExp(target))).toBeTruthy();
    expect(dialog.getByText(/already published/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it('reports an initial commit without opening an undo confirmation', async () => {
    vi.spyOn(api, 'undoLastCommitInfo').mockRejectedValue('The initial commit cannot be undone.');
    render(<><ChangesView /><ConfirmModal /></>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo Last Commit' })); });
    expect(useAppStore.getState().toasts.at(-1)?.text).toContain('initial commit');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('defaults to Soft and requires explicit confirmation for Hard', () => {
    const onReset = vi.fn();
    const onClose = vi.fn();
    render(<ResetModal branch="dev" sha={target} subject="Initial commit" onClose={onClose} onReset={onReset} />);
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByRole('radio', { name: /Soft/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenLastCalledWith('soft');
    fireEvent.click(dialog.getByRole('radio', { name: /Mixed/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenLastCalledWith('mixed');
    fireEvent.click(dialog.getByRole('radio', { name: /Hard/ }));
    const hard = dialog.getByRole('button', { name: 'Hard Reset' }) as HTMLButtonElement;
    expect(hard.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox', { name: /I confirm/ }));
    expect(hard.disabled).toBe(false);
    fireEvent.click(hard);
    expect(onReset).toHaveBeenLastCalledWith('hard');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onReset).toHaveBeenCalledTimes(3);
  });

  it('protects the main and current worktrees and cancels removal without invoking Git', async () => {
    const common = { bare: false, locked: false, prunable: false, head: target };
    vi.spyOn(api, 'listWorktrees').mockResolvedValue([
      { ...common, path: '/repo', branch: 'main', isMain: true, isCurrent: false },
      { ...common, path: '/open', branch: 'dev', isMain: false, isCurrent: true },
      { ...common, path: '/another/checkout', branch: null, isMain: false, isCurrent: false },
    ]);
    const remove = vi.spyOn(api, 'removeWorktree').mockResolvedValue(undefined);
    render(<><WorktreePanel repoId={repoId} branches={[]} /><ConfirmModal /></>);
    fireEvent.click(screen.getByText('Worktrees'));
    const [main, open, linked] = await screen.findAllByRole('button', { name: 'Remove Worktree' }) as HTMLButtonElement[];
    expect(main.disabled).toBe(true);
    expect(open.disabled).toBe(true);
    expect(linked.disabled).toBe(false);
    fireEvent.click(linked);

    const dialog = within(screen.getByRole('dialog', { name: 'Remove Worktree?' }));
    expect(dialog.getByText(/\/another\/checkout/)).toBeTruthy();
    expect(dialog.getByText(/Detached HEAD/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(remove).not.toHaveBeenCalled();
  });
});
