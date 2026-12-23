# Local Linux test lane (bw-qhru.7). Build context is the repo root, filtered by .dockerignore; run through
# `npm run test:linux` (scripts/linux/run.js). The repo is COPYed in, never mounted.
FROM node:20-bookworm

# git for tests that commit. No display server or VS Code libraries: the integration tier runs under plain node (bw-qhru.6).
# bubblewrap and socat are what Claude Code's sandbox needs (bw-dhns.7); python3 is a route of the escape suite.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl bubblewrap socat python3 \
    && rm -rf /var/lib/apt/lists/*

# @beads/bd's postinstall skips the binary download when CI is set, so make sure it is unset (as ci.yml did).
RUN env -u CI npm install -g @beads/bd && bd version

# The boundary step only (bw-dhns.7): a Dolt server for bd, and the real Claude Code. Claude stays off PATH, so the
# other steps run as they did without it.
RUN curl -sSfL https://github.com/dolthub/dolt/releases/latest/download/install.sh | bash && dolt version
RUN npm install --prefix /opt/claude @anthropic-ai/claude-code@2.1.356 && /opt/claude/node_modules/.bin/claude --version

RUN git config --global user.email linux-lane@example.invalid \
 && git config --global user.name "Linux lane" \
 && git config --global init.defaultBranch main \
 && git config --global --add safe.directory '*'

WORKDIR /work
# Dependencies are a cached layer keyed on the lockfile (bw-qhru.7); the source copy below is the only layer that changes per run.
COPY package.json package-lock.json ./
RUN npm ci
COPY . /work
CMD ["node", "scripts/linux/run-steps.js"]
