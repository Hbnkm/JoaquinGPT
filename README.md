# JoaquinGPT

JoaquinGPT is a polished, private-by-default AI chat app with a real language-model connection, streamed answers, conversation history, code-copy buttons, and a responsive interface. The local server and Vercel deployment both use Node.js; no third-party packages are required.

> **You need to connect an AI provider.** JoaquinGPT does not pretend to generate AI answers when it has no model configured. Your provider may charge for API usage; check its current pricing and terms.

## Quick start (local)

Requirements: Node.js 20 or newer.

```sh
cp .env.example .env
```

Open `.env` and add your provider's API key:

```dotenv
OPENAI_API_KEY=your-key-here
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

Then start JoaquinGPT:

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). The API key is read only by the server; it is never sent to the browser or saved in chat history. Keep `.env` private and do not commit it.

## Deploy to Vercel

The app uses Vercel's standard layout: static files (`index.html`, `app.js`, and `styles.css`) live at the repository root, and serverless functions live in `api/`. Vercel automatically serves the root page and maps `/api/config` and `/api/chat` to their function files. `vercel.json` only sets the chat function's maximum duration; there are no custom build or route rules.

1. Import this repository into Vercel and set **Root Directory** to the repository root (`.`), not a subfolder.
2. Leave **Build Command** and **Output Directory** at their defaults/blank for this plain static site with API functions.
3. In **Project → Settings → Environment Variables**, add:
   - `OPENAI_API_KEY` — your provider's secret key.
   - `OPENAI_BASE_URL` — for OpenAI, `https://api.openai.com/v1` (optional if using the default).
   - `OPENAI_MODEL` — a model your account can access (optional; default is `gpt-4o-mini`).
4. Choose the environments where those variables should apply, save, then **redeploy** so the new values take effect.

Vercel serves the chat UI and the `/api/config` and `/api/chat` Node functions. Do **not** add the provider key to frontend code or a `NEXT_PUBLIC_` variable. A local Ollama server on your laptop is not reachable from Vercel; for the deployed app, use a hosted provider or a securely reachable API endpoint. The app is not connected until the environment variables are configured.

## Use a local model with Ollama

Install and start [Ollama](https://ollama.com), then download a model, for example:

```sh
ollama pull llama3.2
```

Set these values in `.env` instead of the hosted-provider settings:

```dotenv
OPENAI_API_KEY=ollama
OPENAI_BASE_URL=http://localhost:11434/v1
OPENAI_MODEL=llama3.2
```

Restart JoaquinGPT. Local inference avoids sending conversation content to a hosted model provider (though the local model's capabilities depend on your hardware and model). JoaquinGPT uses the OpenAI-compatible chat-completions endpoint that Ollama provides. This local URL works for local development only, not for a Vercel deployment.

## Other OpenAI-compatible providers

Set `OPENAI_BASE_URL` to the provider's OpenAI-compatible **API base URL**, `OPENAI_API_KEY` to its key, and `OPENAI_MODEL` to a model that your account can access. Use the provider's documented `/v1` base URL (do not include `/chat/completions` in the setting). Restart locally or redeploy after changing environment variables.

Environment variables supplied by your shell override values in `.env`. `PORT` and `HOST` can also be set for local development; the defaults are port `3000` and host `0.0.0.0`.

## What it does

- Streams model responses into a clean chat interface.
- Keeps up to 40 recent conversations in browser `localStorage`; there is no user account or server-side conversation database.
- Renders common Markdown, lists, links, and fenced code blocks; supports copying answers and code.
- Lets you stop a generation, retry the last answer, start a fresh chat, and copy a conversation.
- Keeps credentials server-side and includes helpful setup/provider error messages.
- Uses only Node.js built-ins; no package installation is required.

Conversation text is sent to whichever AI provider you configure. Browser history is stored on that browser/device. Avoid entering secrets or sensitive personal data unless you have reviewed your provider's privacy and retention policies.

## Development and tests

```sh
npm run dev
npm test
```

The integration tests use a small local mock provider and do not call a paid API.

## Deployment security

The app does not include user authentication, rate limiting, or database-backed accounts. Anyone who can access a deployed URL may be able to use the configured provider account. Protect the deployment before sharing it publicly, and use HTTPS with a trusted API provider. Never commit `.env` or put a provider key in frontend code.
