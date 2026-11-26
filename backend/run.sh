#!/usr/bin/env bash
# Boot the HireMind FastAPI service.
# Expects the conda base env (or any env with the requirements installed).
# If you use a named conda env, replace `activate` with `conda activate yourenv`.
set -euo pipefail
cd "$(dirname "$0")/.."
# Activate conda if available, otherwise rely on the ambient Python.
if command -v conda >/dev/null 2>&1; then
  # shellcheck disable=SC1091
  source "$(conda info --base)/etc/profile.d/conda.sh"
  conda activate base
fi
exec uvicorn backend.app:app --reload --port 8000
