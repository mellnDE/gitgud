import { describe, expect, it } from 'vitest';
import type { RemoteInfo } from '../../types/git';
import { pullRequestUrl } from './BranchTools';

const remote: RemoteInfo = {
  name: 'team/review',
  fetchUrl: 'https://forge.example/gitea/team/app.git',
  pushUrl: 'git@forge.example:team/app.git',
  explicitPushUrls: [],
  webUrl: 'https://forge.example/gitea/team/app',
};

describe('pull request links', () => {
  it('uses the fetched branch names and preserves the forge subpath', () => {
    const base = 'refs/remotes/team/review/main';
    const head = 'refs/remotes/team/review/feat/release#2';
    expect(pullRequestUrl(base, head, [remote], 'gitea'))
      .toBe('https://forge.example/gitea/team/app/compare/main...feat%2Frelease%232');
    expect(pullRequestUrl(base, head, [remote], 'github'))
      .toBe('https://forge.example/gitea/team/app/compare/main...feat%2Frelease%232?expand=1');
  });

  it('requires both fetched branches on the same remote and a browser URL', () => {
    const base = 'refs/remotes/team/review/main';
    expect(pullRequestUrl(base, 'refs/heads/topic', [remote], 'gitea')).toBeUndefined();
    expect(pullRequestUrl('refs/remotes/team/review/topic', 'refs/remotes/team/main',
      [remote, { ...remote, name: 'team' }], 'gitea')).toBeUndefined();
    expect(pullRequestUrl(base, 'refs/remotes/other/topic', [remote], 'gitea')).toBeUndefined();
    expect(pullRequestUrl(base, 'refs/remotes/team/review/topic', [{ ...remote, webUrl: 'file:///tmp/app' }], 'gitea')).toBeUndefined();
  });
});
