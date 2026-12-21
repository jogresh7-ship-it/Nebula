# Nebula deployment notes

This project is a renamed packaging of the supplied Anivexa API source. Provider modules, extractor modules, API routing, and the existing tests have been retained.

## Cloudflare Pages

- Framework preset: None
- Build command: leave blank (the static assets and Pages Functions are already in the repository)
- Build output directory: `public`
- Root directory: repository root
- The Pages Functions directory is `functions/` at the repository root.
- The Pages static `/docs` page is `public/docs/index.html`; `public/_routes.json` excludes `/docs` and its assets from the catch-all function so Pages can serve it as a static asset.

## Streaming backend note

Some provider paths may require Node-specific networking or proxy behavior. The project already contains an optional backend-forwarding layer in `core/backend.js`. If a provider cannot run in the Workers runtime, configure `BACKEND_URL` and `BACKEND_PROVIDERS` on the Pages project and run the Node backend separately. Do not assume every provider or real playback path is verified solely because the Pages site deploys.

## Verification status

The source archive contains 14 provider modules and 8 extractor modules. A local test attempt in the packaging environment was blocked by an incomplete `npm ci` installation (`sval` was missing its installed entry point after the dependency install timed out). Therefore this package is not being represented as fully tested, and live provider playback has not been verified here.
