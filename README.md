# Document RAG pipeline

Read PDF, DOCX (including tables), Markdown, and UTF-8 text files; summarize
them and answer questions using retrieved excerpts with source citations.
The default provider is local Ollama. OpenAI is optional.

## Lumen web app

The project also includes a React + TypeScript interface with a FastAPI backend,
persistent documents and conversations, and source excerpts. See **[WEB_APP.md](WEB_APP.md)**
for local setup, usage, architecture, and the prepared Docker/Kubernetes files.
After building the frontend and installing `requirements-web.txt`, run
`python run_web.py` and open http://127.0.0.1:8000. No live deployment is configured.

For the prepared free-tier cloud version with hosted Llama, see
[CLOUD_DEPLOYMENT.md](CLOUD_DEPLOYMENT.md). It uses Render, Neon and Cloudflare
Workers AI, with password protection and persistent uploads. Account setup and
live validation are required before a deployment is complete.

## Quick start

Install Python 3.10 or newer and [Ollama](https://ollama.com/download).
Download or clone this repository, open PowerShell in the project folder,
then run:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
ollama pull llama3.2
ollama pull nomic-embed-text
```

Keep the Ollama app running, or start `ollama serve` in a separate terminal.
Place your PDF, DOCX, Markdown, or UTF-8 text files in `documents`, then run:

```powershell
.\.venv\Scripts\python.exe RAG_Pipeline.py --provider ollama --skip-summary
```

Type a question at the `Question:` prompt. Answers appear in the terminal;
enter `exit` to quit. No OpenAI key is required for local Ollama.
Documents, generated results, and `.env` are excluded from version control.
The repository does not include the PDF used during local verification.

## Run

With dependencies installed in your selected Python environment, keep Ollama
running, open PowerShell in the project folder, and run:

```powershell
python RAG_Pipeline.py --skip-summary --question "What are the main findings?"
```

This indexes the files in `documents` and answers one question.
To ask multiple questions interactively:

```powershell
python RAG_Pipeline.py --skip-summary
```

Enter `exit` to quit. To include a summary before Q&A, omit `--skip-summary`.
Full summarization of long documents makes many model calls
and can take several minutes or longer on a CPU. Progress is printed for
embedding batches and each summary section.

Other commands:

```powershell
# Check extraction and chunking without any model/API requests.
python RAG_Pipeline.py --check

# Summarize without creating unnecessary embeddings.
python RAG_Pipeline.py --summarize-only

# Use a specific file or recursively scan a folder.
python RAG_Pipeline.py "C:\path\to\report.pdf" --skip-summary --question "What is the conclusion?"

# Run the offline regression tests.
python -m unittest -v
```

The default `documents` folder and `.env` are resolved beside the script,
even when launched from another working directory. Explicit relative paths
are resolved from your current working directory. Existing environment
variables take precedence over `.env`; `--provider` overrides `RAG_PROVIDER`.

## Setup on a new environment

Use Python 3.10 or newer and install dependencies. A virtual environment
keeps the project's packages isolated:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
.\.venv\Scripts\python.exe RAG_Pipeline.py --check
```

Select `.venv\Scripts\python.exe` using **Python: Select Interpreter** in
VS Code. The commands elsewhere in this document use `python`; substitute
`.\.venv\Scripts\python.exe` when using the virtual environment without activation.

PDF extraction uses PyMuPDF. This handled the PDF used for local verification much faster than
the previous pypdf reader, which produced malformed-font warnings.

## Option 1: local Ollama (no OpenAI API key)

Install [Ollama](https://ollama.com/download) if needed, then run:

```powershell
ollama pull llama3.2
ollama pull nomic-embed-text
ollama list
```

Keep the Ollama app/server running. If it is not running, start the app or
run `ollama serve` in another terminal. Set these values in `.env`:

```dotenv
RAG_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_CHAT_MODEL=llama3.2
OLLAMA_EMBEDDING_MODEL=nomic-embed-text
```

Local inference uses your computer's RAM/CPU/GPU. A remote `OLLAMA_BASE_URL`
sends the document text to that server.

## Option 2: OpenAI API and your ChatGPT Plus subscription

This script authenticates to the OpenAI API using an API key. **ChatGPT Plus
does not provide that key or include this script's API usage. API billing is
separate.** See [OpenAI's Plus explanation](https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus)
and the [API quickstart](https://developers.openai.com/api/docs/quickstart).
For assisted API setup in Codex, the OpenAI Developers plugin is also available.

1. Sign in to [OpenAI Platform](https://platform.openai.com/), using your
   existing OpenAI account if desired.
2. Check [API billing](https://platform.openai.com/settings/organization/billing/overview)
   and add payment details/credits as required for your API account. Check
   your project's usage limits as well.
3. Open [API keys](https://platform.openai.com/api-keys), choose your project,
   and create a secret key. Keep it private; do not paste it into chat or
   put it directly in Python code.
4. Open the existing `.env` file beside `RAG_Pipeline.py` and update:

   ```dotenv
   RAG_PROVIDER=openai
   OPENAI_API_KEY=your_api_key_here
   OPENAI_CHAT_MODEL=gpt-4o-mini
   OPENAI_EMBEDDING_MODEL=text-embedding-3-small
   ```

   Replace `your_api_key_here` with the actual key. Leave the Ollama entries
   in place if you want to switch back later. `.env` is excluded by `.gitignore`.
5. Save `.env` and run:

   ```powershell
   python RAG_Pipeline.py --provider openai --skip-summary --question "What are the main findings?"
   ```

OpenAI mode sends extracted text and questions to OpenAI. Embedding and
generation requests consume API usage. Every run rebuilds embeddings;
`--skip-summary` avoids the additional summary requests. No key is configured
in the project's initial `.env`; live OpenAI calls cannot be validated until
you supply your key and your API account has access and quota.

## Troubleshooting and limitations

- **Missing key / authentication failure:** verify `OPENAI_API_KEY` in `.env`.
  An old `OPENAI_API_KEY` environment variable can override the file; remove
  it from the current shell with `Remove-Item Env:OPENAI_API_KEY` if needed.
- **OpenAI quota/rate limit:** check API billing, credits, model access, and
  request limits. A ChatGPT Plus subscription does not resolve API quota.
- **Cannot reach Ollama:** start Ollama, check `OLLAMA_BASE_URL`, and confirm
  the models appear in `ollama list`. Requests time out after five minutes.
- **Missing Ollama model:** run the `ollama pull ...` command shown in the error.
- **No readable text:** scanned PDFs require OCR first. Password-protected
  PDFs must be unlocked. Complex mathematical notation, figures, and tables
  may not survive plain-text extraction accurately.
- **Slow full-document summary:** use `--skip-summary` for Q&A. Keep an
  interactive session open to reuse its embeddings for multiple questions.
- Retrieval uses word-based chunks and cosine similarity. Embeddings and
  chunks live only in memory; answers depend on the retrieved excerpts and
  should be checked against the original document when precision matters.

The offline tests cover document formats, chunking, cosine ranking, OpenAI
response ordering, configuration, and expected service failures. They use
mocked provider responses and do not spend API credits.

## Verification performed

- All 16 offline regression tests pass; `pip check` reports no broken dependencies.
- A locally supplied 83-page PDF (not included in this repository) extracted into 41,327 words and 99 chunks.
- Full-PDF embedding, retrieval, and Q&A completed with local Ollama.
- Summarization, summary combination, and Q&A completed on a 1,000-word PDF excerpt.
  A full 60-section summary was not run to completion because of its runtime.
- Launching from a different working directory passes the document check.
- Live OpenAI inference remains untested because no API key is configured.
