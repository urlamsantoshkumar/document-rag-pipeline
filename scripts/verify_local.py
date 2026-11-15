"""Exercise the running web app with a real document and local model.

Usage: python scripts/verify_local.py "documents/Quantum transport.pdf"
The document and test conversation remain in the workspace for inspection.
"""
import argparse
import json
from pathlib import Path
import time

import httpx

parser = argparse.ArgumentParser()
parser.add_argument("document", type=Path)
args = parser.parse_args()
with httpx.Client(base_url="http://127.0.0.1:8000", timeout=600) as client:
    assert client.get("/").status_code == 200
    print("Frontend and API are available.", flush=True)
    with args.document.open("rb") as stream:
        response = client.post("/api/documents", files={"file": (args.document.name, stream)})
    if response.status_code == 409:
        matches = [d for d in client.get("/api/documents").json() if d["name"] == args.document.name]
        if len(matches) != 1:
            raise RuntimeError("Duplicate upload could not be resolved unambiguously.")
        doc = matches[0]
    else:
        response.raise_for_status()
        doc = response.json()
    deadline, previous = time.monotonic() + 900, None
    while time.monotonic() < deadline:
        docs = client.get("/api/documents").json()
        doc = next(d for d in docs if d["id"] == doc["id"])
        progress = (doc["status"], doc["progress"])
        if progress != previous:
            print(f"{doc['name']}: {progress[0]} {progress[1]}%", flush=True)
            previous = progress
        if doc["status"] == "failed":
            raise RuntimeError(doc["error"])
        if doc["status"] == "ready":
            break
        time.sleep(2)
    else:
        raise TimeoutError("Indexing did not finish within 15 minutes")
    response = client.post("/api/conversations", json={"document_ids": [doc["id"]]})
    response.raise_for_status()
    conversation = response.json()
    print("Generating a grounded answer…", flush=True)
    response = client.post(f"/api/conversations/{conversation['id']}/messages", json={"question": "What is this document about, and what are its main findings?"})
    response.raise_for_status()
    answer = response.json()["messages"][1]
    assert answer["sources"], "Missing sources"
    saved = client.get(f"/api/conversations/{conversation['id']}").json()
    assert len(saved["messages"]) == 2
    print(answer["content"], flush=True)
    print(f"Verified: {doc['words']} words, {doc['chunks']} excerpts, {len(answer['sources'])} sources, persisted conversation.", flush=True)
    output = Path(__file__).resolve().parents[1] / ".data" / "verification.json"
    output.write_text(json.dumps({"document": doc, "conversation": saved}, ensure_ascii=False, indent=2), encoding="utf-8")
