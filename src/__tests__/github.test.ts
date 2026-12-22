import * as github from '@actions/github';

import { resetEnv, setEnv } from './utils';
import { createIssueComment, fetchIssueComment, githubApi, pullContext } from '../github';

jest.mock('@actions/github');

describe(githubApi, () => {
  afterEach(resetEnv);

  it('throws when GITHUB_TOKEN and input are undefined', () => {
    setEnv('GITHUB_TOKEN', '');
    expect(() => githubApi()).toThrow(`requires 'github-token' or a GITHUB_TOKEN`);
  });

  it('returns octokit instance with GITHUB_TOKEN', () => {
    setEnv('GITHUB_TOKEN', 'fakegithubtoken');
    const fakeGithub = {};
    jest.mocked(github.getOctokit).mockReturnValue(fakeGithub as any);
    expect(githubApi()).toBe(fakeGithub);
    expect(github.getOctokit).toBeCalledWith('fakegithubtoken');
  });

  it('returns octokit instance with input', () => {
    setEnv('GITHUB_TOKEN', '');
    const fakeGithub = {};
    jest.mocked(github.getOctokit).mockReturnValue(fakeGithub as any);
    expect(githubApi({ token: 'fakegithubtoken' })).toBe(fakeGithub);
    expect(github.getOctokit).toBeCalledWith('fakegithubtoken');
  });

  it('uses GITHUB_TOKEN before input', () => {
    setEnv('GITHUB_TOKEN', 'fakegithubtoken');
    const fakeGithub = {};
    jest.mocked(github.getOctokit).mockReturnValue(fakeGithub as any);
    expect(githubApi({ token: 'badfakegithubtoken' })).toBe(fakeGithub);
    expect(github.getOctokit).toBeCalledWith('fakegithubtoken');
  });
});

describe(fetchIssueComment, () => {
  const options = { owner: 'org', repo: 'app', number: 42, token: 'test', id: 'preview' };
  const own = { id: 12, user: { id: 5 }, body: '<!-- preview -->\nsummary' };
  const copy = { ...own, id: 11, user: { id: 6 } };
  const iterator = jest.fn();
  const graphql = jest.fn();
  const updateComment = jest.fn();
  const createComment = jest.fn();

  beforeEach(() => {
    graphql.mockResolvedValue({ viewer: { databaseId: own.user.id } });
    jest.mocked(github.getOctokit).mockReturnValue({
      graphql,
      paginate: { iterator },
      rest: { issues: { createComment, updateComment } },
    } as any);
  });

  it('skips copies across pages and only updates the authenticated account’s comment', async () => {
    iterator.mockReturnValue([{ data: [copy] }, { data: [own] }]);
    await createIssueComment({ ...options, body: 'updated' });
    expect(graphql).toHaveBeenCalledTimes(1);
    expect(updateComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: own.id, body: '<!-- preview -->\nupdated' })
    );
  });

  it('creates a new comment when only copies exist', async () => {
    iterator.mockReturnValue([{ data: [copy, { ...own, user: null }] }]);
    await createIssueComment({ ...options, body: 'new' });
    expect(createComment).toHaveBeenCalledTimes(1);
    expect(updateComment).not.toHaveBeenCalled();
  });

  it('requires the exact marker at the beginning of the comment', async () => {
    iterator.mockReturnValue([
      {
        data: [
          { ...own, body: 'quoted\n' + own.body },
          { ...own, body: '<!-- preview-2 -->\n' },
        ],
      },
    ]);
    await expect(fetchIssueComment(options)).resolves.toBeUndefined();
    expect(graphql).not.toHaveBeenCalled();
  });

  it('fails closed if GitHub cannot identify the account', async () => {
    iterator.mockReturnValue([{ data: [copy] }]);
    graphql.mockResolvedValueOnce({ viewer: { databaseId: null } });
    await expect(fetchIssueComment(options)).rejects.toThrow('Could not verify');
  });
});

describe(pullContext, () => {
  it('throws when github context event is not a pull request', () => {
    jest.mocked(github.context).eventName = 'push';
    expect(() => pullContext()).toThrow('Could not find the pull request context');
  });

  it('returns pull request context', () => {
    jest.mocked(github.context).eventName = 'pull_request';
    jest.mocked(github.context).issue = { owner: 'fakeowner', repo: 'fakerepo', number: 1337 };
    expect(pullContext()).toMatchObject({ owner: 'fakeowner', repo: 'fakerepo', number: 1337 });
  });
});
