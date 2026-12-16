# The API on Hugging Face

The Python API runs on a free [ZeroGPU Space](https://huggingface.co/docs/hub/en/spaces-zerogpu) called `smart-snack-api`. A free account can have two, once its email is verified and it is more than 30 days old. No card is needed. If Hugging Face changes its free plan, the Space stops; it can't charge an account without a card.

From `backend/`, with the data built (README, "Run it"):

```bash
.venv/bin/python -m huggingface_hub.cli.hf auth login       # once per computer
.venv/bin/python ../deploy/huggingface/publish.py          # every update
```

The first time, publish the website too ([cloudflare/README.md](../../cloudflare/README.md)), then run `publish.py --new-secret`. It gives the Space and the website the same random password, so only the website can use the API.

| File | What it does |
|---|---|
| `space.py` | Starts the API inside Gradio's server, which the free plan requires, and lets the photo recogniser use the GPU |
| `publish.py` | Creates the Space and uploads only the files it needs. Refuses anything but the free hardware. `--stage <folder>` only writes the files to a folder |
| `requirements.txt` | Python packages. torch is the newest version ZeroGPU supports |
| `space-readme.md` | The Space's settings and data credits |

**Sleep:** the Space stops after about two days without visitors. The next visit starts it, and the app says it is waking up.

**Photo scans:** the free GPU has a small daily limit. Past it, or when the GPU is busy for 12 seconds, the recogniser uses the CPU. Barcodes never need the GPU.

**Run the same thing here:** `publish.py --stage /some/folder`, install its `requirements.txt` plus `gradio==6.33.1 spaces`, then `python space.py` in that folder.
