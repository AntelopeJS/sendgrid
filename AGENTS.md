# sendgrid

The AntelopeJS module that implements `@antelopejs/interface-email` on SendGrid's v3 Mail Send API, published as `@antelopejs/sendgrid`.

## Layout

- `src/index.ts`: the module lifecycle. It reads the config and registers the implementation.
- `src/implementations/email/`: the implementation. `message.ts` and `template.ts` turn an email into a `MailRequest`, `batch-plan.ts` packs those that share content into one request, `deliver.ts` and `client.ts` send it, and `batch.ts` answers for each email of a batch. A `Refusal` is an email the module declines before any request.
- `src/test/`: the suites, `support/` and `stand-in/`, a local server that answers Mail Send as SendGrid's documentation says. `benchmark/` compares ways to call it.

## Never send an email twice

Mail Send has no idempotency key. The module sends a request again only when SendGrid said it took nothing: a 429, or a 400 that names other emails of a batch. A lost answer, a timeout, a 502 or a 504 ends as `OUTCOME_UNKNOWN`. Keep it so.

## Versioning

The `@antelopejs/interface-core` and `@antelopejs/interface-email` ranges appear in `package.json`, `playground/package.json`, and the compatibility tables in `README.md` and `playground/README.md`; when you change a minimum, change them together. Every `@antelopejs/*` range is a tilde on its floor, `~0.5.1` or `~1.23.3`; the `dependency:ranges` step refuses `>=0.5.1 <0.6.0`. Only `pnpm run checks --registry` runs that step, on every tracked `package.json`, so a pull request can pass with a range it refuses.

## Tests

- `pnpm test` builds `dist`, then runs `ajs module test .`. The suites in `src/test` run compiled from `dist/test`, each test against a fresh stand-in. They need no SendGrid API key and send no email.
- With `SENDGRID_TEST_API_KEY` set, `src/test/account.test.ts` runs against SendGrid in sandbox mode and the other suites are skipped. The `Testing` section of `README.md` lists the variables.
- `src/test/stand-in/SOURCES.md` names the source of every behaviour the stand-in models. Update it when you change the stand-in.
- `pnpm bench` runs `src/test/benchmark` against the stand-in. `pnpm run checks` and CI never run it.
- `playground/` is a pnpm workspace package used by `pnpm dev` (`ajs project dev` with variables from `.env`). On start it sends a real email to `TEST_EMAIL` with `SENDGRID_API_KEY` (listed in `.env.exemple`). `pnpm run checks` and CI never run it.

<!-- antelopejs-guardrails:start -->
<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->

## Guardrails

CI runs `pnpm run checks` in full on every pull request and reports what failed. The commit hook formats and lints the staged files. Locally, check only what you touched, one test file and not the suite, as the [`verify-changes`](.agents/skills/verify-changes/SKILL.md) skill says.

### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, `@ts-expect-error <reason>`, `SAFETY: <reason>` above a type assertion, and license or tool directives. A reason states what the code does now.

### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.

### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.

### Suppressions

`guardrails.suppressions.json` caps lint directives, `@ts-expect-error`, `SAFETY:` comments and rules a lint config turns off. Over a cap, fix the code or remove another suppression of that kind; only the operator raises a number. After removing suppressions, run `pnpm run suppressions:update` and commit the file.

### Budgets

`guardrails.budgets.json` holds performance budgets, every number a ceiling the tests read. Bring a measurement back under its budget; a pull request that raises one fails `checks` unless a commit message or the pull request body has a `Budget-Raise: <reason>` line.

<!-- antelopejs-guardrails:end -->
