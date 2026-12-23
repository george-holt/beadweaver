# Spike bw-dhns.4. Built on the Linux lane image (scripts/linux/Dockerfile), which holds the repo in /work.
#   docker build -f scripts/linux/Dockerfile --load -t beadweaver-linux .
#   docker build -f docs/spikes/claude-sandbox-linux/Dockerfile --load -t bw-sandbox-spike docs/spikes/claude-sandbox-linux
FROM beadweaver-linux
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap socat strace curl \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code && claude --version
RUN curl -sSfL https://github.com/dolthub/dolt/releases/latest/download/install.sh | bash && dolt version
RUN useradd -m probe
COPY stub.js probe.js /spike/
USER probe
RUN git config --global user.email probe@example.invalid \
 && git config --global user.name probe \
 && git config --global init.defaultBranch main
WORKDIR /home/probe
