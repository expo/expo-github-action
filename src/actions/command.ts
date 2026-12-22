import { getInput, info, setFailed } from '@actions/core';
import { context as githubContext } from '@actions/github';

import {
  BuildInfo,
  appPlatformDisplayNames,
  appPlatformEmojis,
  easBuild,
  getBuildLogsUrl,
  parseCommand,
  projectInfo,
  projectOwner,
} from '../expo';
import { Reaction, createIssueComment, createReaction, githubApi, issueComment } from '../github';
import { template } from '../utils';
import { executeAction } from '../worker';

export const MESSAGE_ID = `app:@{projectOwner}/{projectSlug} {cli} {cmdName}`;

export function commandInput() {
  return {
    reaction: '+1' as Reaction['content'],
    githubToken: getInput('github-token'),
  };
}

executeAction(commandAction);

async function canRunCommand(token: string) {
  const { action, comment, sender } = githubContext.payload;
  const author = comment?.user;
  // An edit can be made by someone other than the original author.
  if (
    (action !== 'created' && action !== 'edited') ||
    !author?.login ||
    !author.id ||
    sender?.id !== author.id
  ) {
    return false;
  }

  const { data } = await githubApi({ token }).rest.repos.getCollaboratorPermissionLevel({
    ...githubContext.repo,
    username: author.login,
  });
  return data.user?.id === author.id && ['write', 'admin'].includes(data.permission);
}

export async function commandAction(input = commandInput()) {
  const [comment, context] = issueComment();
  if (!comment) {
    return;
  }

  const command = parseCommand(comment);
  if (!command) {
    info("Comment didn't contain a valid expo/eas command");
    return;
  }

  if (!(await canRunCommand(input.githubToken))) {
    await createReaction({ ...context, token: input.githubToken, content: '-1' }).catch(() => {
      info('Ignoring command, provided by user without `write`, `maintain`, or `admin` access.');
    });
    return;
  }

  const cmdName = command.args[0];
  if (command.cli !== 'eas' || cmdName !== 'build') {
    setFailed(`We don't support \`${command.cli} ${cmdName}\` yet`);
    await createIssueComment({
      ...context,
      token: input.githubToken,
      id: `${context.comment_id ?? context.number}`,
      body: createHelpComment({
        input: comment,
        buildProfiles: [],
      }),
    });
    return;
  }

  if (input.reaction) {
    await createReaction({
      ...context,
      token: input.githubToken,
      content: input.reaction,
    });
  }

  const project = await projectInfo('');
  if (!project.owner) {
    project.owner = await projectOwner();
  }
  const variables: Record<string, string> = {
    projectName: project.name,
    projectOwner: project.owner || '',
    projectSlug: project.slug,
    cli: command.cli,
    cmdName,
  };

  const messageId = template(MESSAGE_ID, variables);
  const result = await easBuild(command);
  await createIssueComment({
    ...context,
    token: input.githubToken,
    id: messageId,
    body: createBuildComment(result),
  });
}

type HelpCommentInput = {
  input: string;
  buildProfiles: string[];
};

function createHelpComment(input: HelpCommentInput) {
  const buildArgs = ['build'];
  if (input.buildProfiles.length) {
    buildArgs.push(`--profile <${input.buildProfiles.join('|')}>`);
  }
  return [
    `> ${input.input}`,
    '',
    `I didn't recognize your command, please retry with one of the commands below.`,
    createDetails({
      summary: 'Available commands',
      details: [
        '### EAS-CLI',
        `- \`eas ${buildArgs.join(' ')}\` start a build.`,
        // '',
        // '### EXPO-CLI',
        // '- `expo publish` deploy a project to Expo hosting',
      ].join('\n'),
    }),
  ].join('\n');
}

function createDetails({ summary, details }: { summary: string; details: string }): string {
  return `<details><summary>${summary}</summary>\n\n${details}\n</details>`;
}

function createBuildComment(builds: BuildInfo[]) {
  const buildLinks = builds.map(
    build =>
      ` ${appPlatformEmojis[build.platform]} [${
        appPlatformDisplayNames[build.platform]
      } build details](${getBuildLogsUrl(build)}) `
  );

  const firstBuild = builds[0];
  return [
    `Commit ${firstBuild.gitCommitHash} is building...`,
    '',
    `|${buildLinks.join('|')}|`,
    `|${Array(buildLinks.length).fill(':-:').join('|')}`,
    '',
    createDetails({
      summary: 'Build Details',
      details: [
        '## Summary',
        '',
        `- **Distribution**: \`${firstBuild.distribution}\``,
        `- **Build profile**: \`${firstBuild.buildProfile}\``,
        `- **SDK version**: \`${firstBuild.sdkVersion}\``,
        `- **App version**: \`${firstBuild.appVersion}\``,
        `- **Release channel**: \`${firstBuild.appVersion}\``,
      ].join('\n'),
    }),
  ].join('\n');
}
