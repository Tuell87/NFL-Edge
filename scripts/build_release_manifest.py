#!/usr/bin/env python3
"""Fingerprint the exact Pages staging directory before creating the artifact."""
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

MANIFEST = "data/release_manifest.json"


def write_manifest(root, sha, run_id, run_attempt):
    target = root / MANIFEST
    target.parent.mkdir(parents=True, exist_ok=True)
    files = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
             for path in sorted(root.rglob("*"))
             if path.is_file() and path != target and path.name != ".nojekyll"}
    if "index.html" not in files or "data/research_status.json" not in files:
        raise ValueError("Pages staging directory is incomplete")
    output = {"release_sha": sha, "run_id": run_id, "run_attempt": run_attempt,
              "generated_at": datetime.now(timezone.utc).isoformat(), "files": files}
    target.write_text(json.dumps(output, sort_keys=True) + "\n", encoding="utf-8")
    return target


if __name__ == "__main__":
    write_manifest(Path(sys.argv[1]), os.environ["GITHUB_SHA"], os.environ["GITHUB_RUN_ID"],
                   os.environ["GITHUB_RUN_ATTEMPT"])
