FROM node:24-bookworm-slim AS node
FROM python:3.12-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN apt-get update && apt-get install -y --no-install-recommends bash ca-certificates curl jq ffmpeg fontconfig fonts-liberation fonts-noto-core libatomic1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN node /usr/local/lib/node_modules/npm/bin/npm-cli.js ci --ignore-scripts --no-audit --no-fund
COPY .github/requirements .github/requirements
RUN pip install --no-cache-dir --require-hashes -r .github/requirements/ai-clips.txt && pip install --no-cache-dir --require-hashes -r .github/requirements/opencv.txt
RUN pip install --no-cache-dir --no-deps yt-dlp==2026.12.12
COPY scripts/ai_clips_*.py scripts/caption_ass.py scripts/install_burn_fonts.py scripts/import_url_guard.py scripts/
RUN python3 -I scripts/install_burn_fonts.py /usr/local/share/fonts/clip-dash /tmp/fonts && fc-cache -f
COPY .github/workflows/ai-*.yml .github/workflows/
COPY src/lib/aiClipsTranscriptMerge.ts src/lib/
COPY worker/run.cjs worker/
RUN useradd -m -u 10001 processor && chown processor /app
USER processor
ENV HOME=/home/processor
ENTRYPOINT ["node","worker/run.cjs"]
