#!/usr/bin/env bash
set -euo pipefail
model_dir="$HOME/.cache/unlinux-model"
file=qwen2.5-3b-instruct-q4_k_m.gguf
digest=626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d
revision=7dabda4d13d513e3e842b20f0d435c732f172cbe
mkdir -p "$model_dir"
cd "$model_dir"
if ! echo "$digest  $file" | sha256sum --status -c; then
  curl --fail --location --retry 3 -o "$file.download" "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/$revision/$file"
  echo "$digest  $file.download" | sha256sum -c -
  mv "$file.download" "$file"
fi
docker run -d --name unlinux-inference -p 127.0.0.1:11450:8080 \
  -v "$model_dir:/models:ro" ghcr.io/ggml-org/llama.cpp@sha256:472fde764c6c0d48d76f6563aeef68fedb7bb3514b2e2b5b71997cae26412ccb \
  --model "/models/$file" --alias unlinux-local --host 0.0.0.0 --port 8080 \
  --threads 4 --ctx-size 8192 --parallel 1 --jinja
for attempt in {1..90}; do
  if curl -fsS http://127.0.0.1:11450/health >/dev/null 2>&1; then exit 0; fi
  sleep 2
done
docker logs --tail 20 unlinux-inference
exit 1
