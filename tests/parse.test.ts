/**
 * Snapshot tests for `parseHelp` against captured help-text shapes from three
 * real-world CLI families. These are hand-trimmed, not live captures, but
 * match each tool's actual `--help` formatting closely enough to exercise the
 * parser's heading and flag-line heuristics.
 *
 * Implementation: task T3.
 */

import { describe, expect, it } from 'vitest';

import { parseHelp } from '../src/probe/parse.js';

const GIT_STYLE = `usage: git log [<options>] [<revision-range>] [[--] <path>...]

Options:
  --oneline              shorthand for "--pretty=oneline --abbrev-commit"
  -n, --max-count <n>    limit the number of commits to output
  --author <pattern>     limit to commits with author matching <pattern>

Commands:
  log                    show commit logs
  status                 show the working tree status
`;

const DOCKER_STYLE = `Usage:  docker container ls [OPTIONS]

List containers

Options:
  -a, --all             Show all containers (default shows just running)
  --format=<string>     Format output using a custom template
  -q, --quiet           Only display container IDs

Commands:
  create      Create a new container
  rm          Remove one or more containers
`;

const FFMPEG_STYLE = `usage: ffmpeg [options] [[infile options] -i infile]... {[outfile options] outfile}...

Options:
  -y                     overwrite output files
  -f <fmt>                force format
  -loglevel=<level>       set logging level

Global Options:
  -report                 generate a report
`;

describe('parseHelp snapshots', () => {
  it('parses a git-style help document', () => {
    expect(parseHelp(GIT_STYLE)).toMatchSnapshot();
  });

  it('parses a docker-style help document', () => {
    expect(parseHelp(DOCKER_STYLE)).toMatchSnapshot();
  });

  it('parses an ffmpeg-style help document', () => {
    expect(parseHelp(FFMPEG_STYLE)).toMatchSnapshot();
  });
});
