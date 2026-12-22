import * as core from '@actions/core';
import * as exec from '@actions/exec';
import { context, getOctokit } from '@actions/github';
import * as io from '@actions/io';

import { commandAction } from '../../actions/command';
import * as github from '../../github';

jest.mock('@actions/core');
jest.mock('@actions/exec');
jest.mock('@actions/github');
jest.mock('@actions/io');
jest.mock('../../worker');

const input = { githubToken: 'test', reaction: '+1' as const };
const repo = { owner: 'org', repo: 'app' };
const user = { login: 'author', id: 12, type: 'User' };
const permission = jest.fn();
const react = jest.fn();
const reply = jest.spyOn(github, 'createIssueComment').mockImplementation(jest.fn());

beforeEach(() => {
  context.eventName = 'issue_comment';
  jest.mocked(context).repo = repo;
  jest.mocked(context).issue = { ...repo, number: 42 };
  context.payload = {
    action: 'created',
    sender: user,
    comment: { id: 5, user, body: '#eas build -p ios --profile development' },
  };
  jest.mocked(getOctokit).mockReturnValue({
    rest: {
      repos: { getCollaboratorPermissionLevel: permission },
      reactions: { createForIssueComment: react },
    },
  } as any);
  react.mockResolvedValue({});
});

describe(commandAction, () => {
  it.each(['none', 'read'])('only reacts with thumbs down for %s access', async level => {
    permission.mockResolvedValue({ data: { permission: level, user } });
    await commandAction(input);
    expect(react).toHaveBeenCalledTimes(1);
    expect(react).toHaveBeenCalledWith({ ...repo, comment_id: 5, content: '-1' });
    expect(reply).not.toHaveBeenCalled();
    expect(exec.getExecOutput).not.toHaveBeenCalled();
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('ignores edits by another user even if the reaction fails', async () => {
    context.payload.action = 'edited';
    context.payload.sender = { ...user, id: 99 };
    react.mockRejectedValueOnce(new Error('Read-only token'));
    await commandAction(input);
    expect(permission).not.toHaveBeenCalled();
    expect(react).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it('rejects a permission lookup for a different account', async () => {
    permission.mockResolvedValue({ data: { permission: 'admin', user: { id: 99 } } });
    await commandAction(input);
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it('fails closed if GitHub cannot verify access', async () => {
    permission.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(commandAction(input)).rejects.toThrow('Unavailable');
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it.each(['write', 'admin'])('preserves build options for %s access', async level => {
    permission.mockResolvedValue({ data: { permission: level, user } });
    jest.mocked(io.which).mockResolvedValue('eas');
    const project = { slug: 'app', owner: 'org', ownerAccount: { name: 'org' } };
    jest
      .mocked(exec.getExecOutput)
      .mockResolvedValueOnce({ stdout: JSON.stringify(project), stderr: '', exitCode: 0 })
      .mockResolvedValueOnce({ stdout: JSON.stringify([{ project }]), stderr: '', exitCode: 0 });
    await commandAction(input);
    expect(permission).toHaveBeenCalledWith({ ...repo, username: user.login });
    expect(react).toHaveBeenCalledWith({ ...repo, comment_id: 5, content: '+1' });
    expect(exec.getExecOutput).toHaveBeenLastCalledWith(
      'eas',
      [
        'build',
        '-p',
        'ios',
        '--profile',
        'development',
        '--json',
        '--non-interactive',
        '--no-wait',
      ],
      expect.anything()
    );
    expect(reply).toHaveBeenCalledTimes(1);
  });
});
