# Free-tier cloud deployment

This deployment runs independently of your laptop. It uses the existing Docker
image on **Render Free**, **Neon Free PostgreSQL**, and **Cloudflare Workers AI**
on the Workers Free plan. It is an owner-only personal workspace, protected with
an HTTPS browser sign-in prompt. It does not create separate accounts for visitors.

## Current state

The repository contains the deployment configuration and cloud integration.
An actual live URL is available only after the accounts, secrets, build and
end-to-end checks below are completed. No public deployment is implied by this file.

## 1. Create the free accounts

- [Render](https://dashboard.render.com/): use the Free web-service instance.
- [Neon](https://console.neon.tech/): create a Free project called `lumen-rag`.
- [Cloudflare](https://dash.cloudflare.com/): use the Workers Free plan.

You can connect the Render and Neon integrations in ChatGPT to let the assistant
configure these resources. Sign up, accept service terms and complete verification
yourself. Do not paste passwords, database URLs or API tokens into the conversation.
Do not select a paid plan, add paid disks, enable paid upgrades, or purchase a domain.

## 2. Prepare the database and inference credentials

In Neon, select **Connect** and copy the PostgreSQL connection string. Keep its
`sslmode=require` parameter. Set this as `DATABASE_URL` in Render's secret
environment settings. The backend selects the installed psycopg 3 driver
automatically. A fresh cloud database starts empty; local documents and chats
are not uploaded automatically.

In Cloudflare, go to **Workers AI → Use REST API**. Create a Workers AI API token
using the provided template, restricted to your account, and copy the Account ID.
Save the token directly as Render's `CLOUDFLARE_API_TOKEN` and the account ID as
`CLOUDFLARE_ACCOUNT_ID`. Follow the [official token setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/).

The default models are:

- Chat: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
- Embeddings: `@cf/baai/bge-m3`.

These requests go to Cloudflare, not OpenAI. No OpenAI API key or paid ChatGPT plan
is required. Uploaded document text, questions and retrieved context are sent to
Cloudflare for inference. Original files, indexed text, vectors and saved chats
are stored in Neon; Render handles uploads and serves the interface.

## 3. Deploy the repository on Render

1. In Render, choose **New → Blueprint** and connect the GitHub repository
   `urlamsantoshkumar/document-rag-pipeline`. Grant access to this repository.
2. Select `main`. Render reads the root `render.yaml`.
3. Verify the preview contains **one Free web service** and no paid resources.
4. Supply the three secret settings from step 2 when prompted.
5. Deploy and wait for the Docker build and health check to pass.
6. Open the returned `https://…onrender.com` URL. Do not guess the URL from the
   service name: Render may add a suffix.
7. Sign in with username `owner`. Find the generated `LUMEN_ACCESS_PASSWORD` in
   the service's environment settings and save it in your password manager.

If Blueprint creation asks for a paid plan or billing details, use **New → Web
Service** with the same GitHub repo, **Docker** runtime and **Free** instance.
Copy the settings from `render.yaml`, and set a unique password of at least
16 characters as `LUMEN_ACCESS_PASSWORD`. Do not proceed with a paid resource.

`LUMEN_PUBLIC_MODE=true` requires authentication and a persistent PostgreSQL
database. Render supplies `RENDER_EXTERNAL_URL`, which is used as the allowed
browser origin. For another host or a custom URL, set `LUMEN_PUBLIC_ORIGIN` to the
exact HTTPS origin, without a trailing path. Only `/api/health` is public.
Keep **one worker and one instance**. Auto-deployment on commits is disabled;
use Render's manual deployment after testing changes.

## 4. Verify before sharing

1. In a private browser window, verify the website asks for credentials. API
   document and conversation URLs must also require sign-in.
2. Sign in, upload a small non-sensitive text file and wait for indexing.
3. Ask a question whose answer appears in the file. Check the answer and sources.
4. Reload and reopen the saved conversation.
5. Restart the Render service. Verify the document and chat are still present;
   indexed questions should work without uploading again.
6. Stop local Python and Ollama, then test the cloud URL from your phone.

The owner password gives full access to one shared workspace. Share it only with
people who should read and delete everything in that workspace. Use an incognito
window on shared computers; browser Basic authentication may be cached until the
browser session ends. A public multi-user service requires separate user accounts
and per-user document isolation before allowing unrestricted visitors.

## Free limits and persistence

- [Render Free](https://render.com/docs/free) sleeps after 15 idle minutes; the
  next visit can take about a minute to start. Its local disk is disposable.
  Without a payment method, exceeding included bandwidth suspends free services
  instead of charging for additional bandwidth. Monitor usage and keep Free selected.
- [Neon Free](https://neon.com/pricing) currently includes 1 GB per project and
  100 CU-hours monthly per project. Keep the project on Free and monitor storage.
- [Cloudflare Workers AI Free](https://developers.cloudflare.com/workers-ai/platform/pricing/)
  includes 10,000 neurons per day; requests fail after the allowance is exhausted.
  Keep Workers Free selected. Some other models require payment; do not substitute
  them or enable paid inference automatically.

Plan details were checked on November 16, 2026. Free tiers are usage-limited hobby
hosting, not a promise of uninterrupted service or unlimited inference.

Hosted app limits: 10 documents, 10 MB per upload, 50 MB total original uploads,
50,000 words per document, 100 conversations and 20 answers per conversation.
These are application limits, not a guarantee of staying within every vendor
quota. Export important conversations and keep original documents yourself.

Original uploads are saved in the `upload_contents` database table when public
mode is enabled. After a restart, the app restores the original from the database
if reindexing needs it. Deleting a document removes both its stored original and
its vectors. Existing conversations retain their source snapshots until deleted.
Interrupted indexing is marked retryable. This is not a distributed job queue.

Docker is used on Render. The Kubernetes templates remain available for a later
self-hosted cluster; this free deployment does not provision managed Kubernetes.

## Local verification

```powershell
python -m unittest test_access test_cloud test_webapp test_rag_pipeline -v
cd web
npm run build
```

Cloud API tests use HTTP mocks, not real cloud credentials or billable inference.
The live Cloudflare and Neon checks require the connected accounts.

On this Windows computer, Application Control blocked the installed SQLAlchemy
binary extension during testing. A documented pure-Python SQLAlchemy build was
installed in the ignored `.tools/python-pure` directory for local verification:

```powershell
$env:PYTHONPATH = Join-Path (Get-Location) '.tools/python-pure'
python -m unittest test_access test_cloud test_webapp test_rag_pipeline -v
# The same session can run the local website:
python run_web.py
```

This does not change Windows security settings or the system Python packages.
The Linux Docker image installs its own dependencies and does not use `.tools`.
