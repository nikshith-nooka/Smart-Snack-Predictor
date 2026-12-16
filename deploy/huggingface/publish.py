"""Publishes the API to the Hugging Face Space. Run from backend/ after `hf auth login`:
  .venv/bin/python ../deploy/huggingface/publish.py
Creates the Space the first time (free ZeroGPU hardware, never anything paid), then uploads only the files listed here."""
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from huggingface_hub import HfApi

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BACKEND = ROOT / "backend"
FREE = {"zero-a10g"}  # ZeroGPU's hardware name


def stage(to: Path) -> None:
    for name in ("space.py", "requirements.txt"):
        shutil.copy(HERE / name, to / name)
    shutil.copy(HERE / "space-readme.md", to / "README.md")
    skip = shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store")
    shutil.copytree(BACKEND / "app", to / "app", ignore=skip)
    shutil.copytree(BACKEND / "recipes", to / "recipes", ignore=skip)
    for rel in ("ml/__init__.py", "ml/download_vision.py", "models/mood.joblib", "models/nutriscore.joblib",
                "data/processed/snacks.parquet", "data/processed/whole_foods.parquet", "data/processed/dishes.parquet"):
        (to / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(BACKEND / rel, to / rel)


def main() -> None:
    if sys.argv[1:2] == ["--stage"]:  # only write the files to a folder, to look at or run them here
        return stage(Path(sys.argv[2]))
    hub = HfApi()
    repo = f"{hub.whoami()['name']}/smart-snack-api"
    if not hub.repo_exists(repo, repo_type="space"):
        hub.create_repo(repo, repo_type="space", space_sdk="gradio", space_hardware="zero-a10g")
    hardware = hub.get_space_runtime(repo)
    if (hardware.requested_hardware or hardware.hardware) not in FREE:
        sys.exit(f"{repo} is not on free ZeroGPU hardware ({hardware.requested_hardware}). Nothing was uploaded.")
    if "--new-secret" in sys.argv:  # the same random value goes to the Space and the Cloudflare worker, shown nowhere
        value = secrets.token_urlsafe(32)
        hub.add_space_secret(repo, "SNACK_PROXY_SECRET", value)
        subprocess.run(["npx", "wrangler@4", "secret", "put", "SNACK_PROXY_SECRET", "--name", "nikshith-smartsnack"],
                       input=value, text=True, check=True, cwd=ROOT)
    with tempfile.TemporaryDirectory() as tmp:
        stage(Path(tmp))
        hub.upload_folder(repo_id=repo, repo_type="space", folder_path=tmp, commit_message="Update Smart Snack API", delete_patterns="*")
    print(f"Uploaded to https://huggingface.co/spaces/{repo}. It builds for a few minutes, then starts.")


if __name__ == "__main__":
    main()
