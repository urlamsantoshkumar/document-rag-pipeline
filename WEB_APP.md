# Lumen — document workspace

A locally hosted web interface for the existing RAG pipeline. Nothing is deployed
to a public host. The original `RAG_Pipeline.py` command-line app still works.

## Run on this computer

1. Open the Ollama application. Keep it running in the background.
2. Open a PowerShell terminal in `C:\Code\ML - Python`.
3. Run `python run_web.py`.
4. Open **http://127.0.0.1:8000** in your browser.
5. Add PDF, DOCX, Markdown, or text files. Wait for **Ready to chat**, then ask a question.

The frontend has to be built once (see below). `start-web.ps1` builds it when
missing and starts the backend. Use `./start-web.ps1 -Rebuild` after UI changes.
Keep the server terminal open. Press Ctrl+C to stop it.

Documents and chats persist in `.data/`. Your original `documents/` folder is
unchanged; upload files from it through the browser. The web app uses 300-word
chunks with 50-word overlap, so its excerpt counts differ from the CLI.

## New machine setup

Install Python 3.10+ (3.13 recommended for containers), Node.js 22.12+ and Ollama.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-web.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
ollama pull llama3.2
ollama pull nomic-embed-text
cd web
npm ci
npm run build
cd ..
.\.venv\Scripts\python.exe run_web.py
```

For frontend development, run the Python server in one terminal, then `npm run dev`
in `web/` in another. Visit http://127.0.0.1:5173. Vite forwards `/api` to FastAPI.
No API key is bundled into browser code. No external fonts or analytics are loaded.

## What the app does

- Upload multiple files, show real indexing progress, retry failed jobs, and preview extracted text.
- Save document text and vectors once; reuse them across questions and server restarts.
- Search the entire library or select documents before starting a conversation.
- Answer using retrieved excerpts; inspect those excerpts in the source explorer.
- Persist conversations, copy answers, and export chats to Markdown.
- Search and remove documents and conversations; check model status in Settings.

Removing a document deletes its upload and vectors. Saved conversations retain
their existing answer text and source snapshots until those conversations are
removed too. Duplicate content is rejected. Limits: 25 MB per file, 100 documents,
200,000 words per document, 4,000 characters per question. Scanned PDFs need OCR.

## Stack and architecture

| Layer | Implementation |
| --- | --- |
| Interface | React 19, TypeScript, Vite, Lucide icons, responsive CSS, safe Markdown rendering |
| API | FastAPI, Pydantic validation, Uvicorn |
| Database | SQLAlchemy; SQLite with WAL locally, PostgreSQL 17 in container templates |
| Retrieval | Existing Python extraction/chunking/scoring functions; durable JSON embedding vectors |
| Models | Ollama: Llama 3.2 + nomic-embed-text; optional server-side OpenAI settings |
| Packaging | Multi-stage Docker image, Compose, Kubernetes manifests with persistent volumes |

The database stores chunks and vectors; cosine ranking runs in Python. This keeps
the personal workspace portable. A larger multi-user product should move retrieval
to pgvector and jobs to a durable external queue before horizontal scaling. Run
**one API worker and one replica** with the current in-process indexing queue.
Interrupted jobs become retryable after restart. Model requests are serialized
to avoid exhausting a laptop GPU. Failed answers do not leave half-saved messages.

Configuration uses the existing `.env`: `RAG_PROVIDER`, `OLLAMA_BASE_URL`,
`OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL`, and optional OpenAI settings.
`LUMEN_DATA_DIR` overrides the data directory. `DATABASE_URL` selects a different
database. Changing databases does not automatically migrate existing local data.
Changing the embedding model requires reindexing documents through Retry or
reuploading them. API model keys never appear in `/api/status`.

## Tests

```powershell
python -m unittest test_access test_cloud test_webapp test_rag_pipeline -v
cd web
npm run build
```

API integration tests use a temporary database and deterministic model doubles;
they do not consume OpenAI credits. Live Ollama testing is separate.

## Docker preparation (not deployed)

Docker and kubectl were not present on the development computer. Container and
cluster runtime validation must be done once they are installed. These files are
prepared for that step, not a claim of a tested live deployment.

`compose.yaml` runs the app, PostgreSQL and Ollama, and downloads the two models.
It binds the website to **127.0.0.1 only**. CPU inference works by default; GPU
support requires host-specific runtime configuration. Allow several GB for model
downloads and sufficient RAM (roughly 8–12 GB available is a useful starting point).

Before running Compose, set a private `POSTGRES_PASSWORD` in `.env` using a long,
random alphanumeric value. Do not commit this file. Then, when ready to test:

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose logs -f app
```

Visit http://127.0.0.1:8000. Stop the Python server first if it uses that port.
`docker compose down` stops services and preserves named volumes. Do not add `-v`
unless you intend to erase the database, uploads and downloaded models.

## Kubernetes preparation (not deployed)

Use a local [kind cluster](https://kind.sigs.k8s.io/docs/user/quick-start/) or a
self-hosted [K3s cluster](https://docs.k3s.io/) with a default storage class.
The templates expose only a ClusterIP service, with no paid load balancer.

After a cluster exists, build/load the image and create the namespace:

```powershell
docker build -t lumen-rag:local .
kind load docker-image lumen-rag:local
kubectl apply -f deploy/kubernetes/namespace.yaml
```

Create a Secret named `lumen-database` in namespace `lumen` with two keys:
`password` (the database password) and `url`
(`postgresql+psycopg://lumen:YOUR_PASSWORD@database:5432/lumen`). Use a private,
untracked secret file or your cluster's secret manager, not a committed manifest.
Use URL-safe password characters or URL-encode the password in the URL.

```powershell
kubectl apply -f deploy/kubernetes/workspace.yaml
kubectl -n lumen wait --for=condition=complete job/download-models --timeout=3600s
kubectl -n lumen rollout status deployment/lumen
kubectl -n lumen port-forward service/lumen 8000:8000
```

The image is local to kind; a separate cluster needs the image imported into its
container runtime or a registry it can access. The default Ollama container runs
on CPU. Pin the Ollama image digest and verify the cluster manifests before a
later live rollout. The app may restart until PostgreSQL becomes ready.

## Costs and later live hosting

This local stack needs no paid website hosting service or OpenAI subscription.
[Docker Desktop is free for personal use](https://docs.docker.com/subscription-billing/desktop-license/).
Self-hosting uses your own machine, electricity and network. Docker and Kubernetes
package and operate the application; they do not provide free public compute or
free GPUs. Public hosting options and limits will be checked when deployment is
requested, without assuming that a free tier can run Llama.

The default remains a **single-user local workspace**. The optional cloud mode
adds owner authentication, an explicit HTTPS browser origin, smaller resource
limits and database-backed original uploads. See [CLOUD_DEPLOYMENT.md](CLOUD_DEPLOYMENT.md)
for the Render Free / Neon Free / Cloudflare Workers AI setup. It needs connected
accounts and live validation before publication. For a multi-user public product,
add individual accounts, document isolation and a durable queue before scaling.
