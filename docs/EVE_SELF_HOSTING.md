# Eve self-hosting contract

The generated Next.js application uses `withEve` for routing and the production supervisor owns one private loopback Eve process.

## Build and process ownership

- `bun run dev` supervises Next.js and its private Eve companion together.
- Eve runs on Node.js 24.19.0 in development and production; the web app keeps its selected execution runtime. Next receives the development companion's loopback origin through `EVE_BASE_URL` and does not start a second Eve process.
- `bun run build` builds Eve before Next.js. On Vercel, Next/`withEve` owns the generated service build.
- `bun run start` loads the local root environment and delegates to the hardened production supervisor. Injected production environments use `bun run start:production` directly when no `.env.local` exists.
- The supervisor starts one web process, one loopback Eve process, and the storage cleanup worker; it validates distinct ports, waits for the listeners, and propagates failure and shutdown to the process trees.
- `bun run eve:dev` and `bun run eve:start` remain explicit diagnostics. Do not run them beside the supervised production lifecycle.
- The Eve application root is `apps/harness`.

## Durable workflow state

Self-hosted Eve stores local Workflow state under `apps/harness/.eve/.workflow-data`. That directory must be persistent before accepting traffic. `compose.production.yml` mounts it as a stable named volume, but that volume is machine-local. The bare Dockerfile intentionally does not declare an anonymous volume; follow `docs/DOCKER_DEPLOYMENT.md` so standalone replacement containers reuse the explicit named volume. Run one Eve/web replica or configure a Workflow world backed by shared durable storage before scaling horizontally. Never bake an existing `.eve` directory into an image.

## Agent sandbox

The agent runs its shell and file tools in a Docker container that carries a Python runtime, so it can extract PDFs, Word documents, and spreadsheets. `apps/harness/agent/sandbox/Dockerfile` defines that image and `apps/harness/agent/sandbox/README.md` documents the contract.

- `eve build` needs a reachable Linux Docker daemon to prepare the sandbox template, and a session needs a reachable daemon to open its container. The build daemon and the runtime daemon do not have to be the same host.
- The application image ships the Docker CLI. The application is built before the image, because the agent sandbox prepares its template against the daemon and the daemon binds the project path of the machine that runs the build. `bun --env-file=.env.local scripts/build-deployment.mjs` packages the prepared templates into `apps/harness/sandbox-images`, and the image build requires that manifest. `compose.production.yml` mounts the host socket at runtime and adds the host docker group through `DOCKER_GID`.
- The CD workflow deploys the prebuilt image to a Docker host over SSH. That host must provide the Docker daemon the agent sandbox uses; the image is built in CI because `eve build` prepares the sandbox template against a daemon. CD loads the packaged templates into the host daemon before starting the stack. Do not deploy to a host without a daemon unless a hosted sandbox provider is configured, and do not prune the `eve-sandbox-template:*` images. A replica whose daemon lacks the loaded template fails with `SandboxTemplateNotProvisionedError`; redeploy to load it again.
- Mounting the Docker socket gives the service control of that daemon, which is a root-equivalent privilege on the host. Run the daemon on a dedicated machine, or use a provider every replica can reach instead.
- Vercel deployments use Vercel Sandbox instead, and the hosted runtime installs the same pinned Python packages while it prepares its snapshot.

## Reverse proxy and separate-service deployments

The integrated process exposes browser traffic through the Next.js origin. If Eve is moved behind a separate origin, set `EVE_NEXT_PRODUCTION_ORIGIN` during the Next.js build and preserve both route families at the Eve ingress without rewriting them:

- `/eve/` for health, sessions, streams, tools, channels, and subagents
- `/.well-known/workflow/` for Workflow callbacks

App-root custom channel routes also need the Eve origin: Next rewrites only `/eve/v1/*`, so the server-side conversation-fork route at `/internal/conversation-forks` posts to `EVE_NEXT_PRODUCTION_ORIGIN` itself. `bun run dev` and `bun run start:production` set that variable; when it is absent, the fork returns a 503 instead of sending a root path to the Next.js origin.

Set the model provider credential on non-Vercel hosts. `AGENT_MODEL_PROVIDER` selects the provider and defaults to `groq`: set `GROQ_API_KEY` for `openai/gpt-oss-120b`, or set `AGENT_MODEL_PROVIDER=openrouter` and `OPENROUTER_API_KEY` for `openrouter/free`. `AGENT_MODEL_ID` and `AGENT_MODEL_CONTEXT_WINDOW` override the model and window. `AI_GATEWAY_API_KEY` still applies when the agent uses an AI Gateway string model ID. Replace the generated placeholders through the host secret manager; the server refuses to start a turn when the selected provider's credential is missing or a placeholder. `bun run dev` loads the repository-root `.env.local` with `--env-file`; workspace scripts that start Eve directly must do the same.
