# Playground

A local AntelopeJS project that sends one real email through `@antelopejs/sendgrid` while you change it. `antelope.config.ts` loads two modules: `sendgrid` from the parent folder, and `playground` from this folder.

## Run it

Set `SENDGRID_API_KEY`, `SENDGRID_SENDER` (a sender your SendGrid account has verified) and `TEST_EMAIL`, in the environment or in a `.env` file at the repository root. Then run the project in watch mode from the repository root:

```bash
pnpm dev
```

`pnpm dev` runs `dotenv -- ajs project dev -w -p playground`. On start, the `playground` module calls `Send` with an HTML and a text body to `TEST_EMAIL`, and logs the message ID or the error. Without one of these variables, it logs an error and sends nothing.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                       | Supported | Tested with |
| ----------------------------- | --------- | ----------- |
| `@antelopejs/interface-core`  | `~0.5.1`  | `0.5.5`     |
| `@antelopejs/interface-email` | `~0.2.2`  | `0.2.3`     |

<!-- antelopejs-docs-compat:end -->
