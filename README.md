<a href="https://github.com/AntelopeJS/antelopejs"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="PROVIDER · SENDGRID: part of AntelopeJS, hexagonal architecture beyond your own code. A glowing button reads Star AntelopeJS."></a>

<div align="center">

# `@antelopejs/sendgrid`

<a href="https://www.npmjs.com/package/@antelopejs/sendgrid"><img data-illustration alt="npm" src="https://img.shields.io/npm/v/@antelopejs/sendgrid?style=for-the-badge&labelColor=000000&color=000000"></a> <a href="./LICENSE"><img data-illustration alt="License" src="https://img.shields.io/npm/l/@antelopejs/sendgrid?style=for-the-badge&labelColor=000000&color=000000"></a> <a href="https://discord.gg/g4pFt6eXqu"><img data-illustration alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000"></a> <a href="https://github.com/AntelopeJS/interface-email/tree/main/docs"><img data-illustration alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000"></a> <a href="https://github.com/AntelopeJS/antelopejs"><img data-illustration alt="Star AntelopeJS" src="https://img.shields.io/github/stars/AntelopeJS/antelopejs?label=Star%20AntelopeJS&style=for-the-badge&labelColor=000000&color=000000&logo=github"></a>

**The AntelopeJS SendGrid module. It sends transactional email through SendGrid's v3 API by implementing the email interface.**

[Documentation](https://github.com/AntelopeJS/interface-email/tree/main/docs) · [Interfaces](#interfaces) · [All interfaces and providers](https://github.com/AntelopeJS/antelopejs#ecosystem)

</div>

The AntelopeJS SendGrid module sends transactional email through [SendGrid](https://sendgrid.com)'s v3 Mail Send API. It implements the email interface, so application modules send messages without depending on the provider.

## Interfaces

| Interface                                                                      | Documentation                                                         |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| [`@antelopejs/interface-email`](https://github.com/AntelopeJS/interface-email) | [Email](https://github.com/AntelopeJS/interface-email/tree/main/docs) |

The module implements `Send`, `SendBatch`, `SendTemplate`, and `GetCapabilities`.

## Install

```bash
ajs project modules add @antelopejs/sendgrid
```

The module ships no default configuration. Add a `config` block and supply a SendGrid API key before you start the project.

## Configuration

Set `SENDGRID_API_KEY` in your runtime environment to a key with the Mail Send permission, and configure a sender that your SendGrid account has verified. Do not commit the API key.

```typescript [antelope.config.ts]
import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "my-project",
  modules: {
    sendgrid: {
      source: {
        type: "package",
        package: "@antelopejs/sendgrid",
        version: ">=0.0.1 <0.1.0",
      },
      config: {
        apiKey: "",
        defaultSender: {
          email: "noreply@example.com",
          name: "My project",
        },
      },
    },
  },
  envOverrides: {
    SENDGRID_API_KEY: "modules.sendgrid.config.apiKey",
  },
});
```

| Key              | Description                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `apiKey`         | Required SendGrid API key, supplied through `SENDGRID_API_KEY` in the example.                                                 |
| `region`         | `"global"` (default) or `"eu"`. An EU subuser's key works only on the EU host, `api.eu.sendgrid.com`.                          |
| `defaultSender`  | Optional sender, `{ email, name? }`, used when a message has no `from`.                                                        |
| `emailWhitelist` | Optional array of regular-expression strings applied to `to`, `cc` and `bcc`. An omitted or empty array allows all recipients. |
| `sandbox`        | `true` has SendGrid validate every message and deliver none. Defaults to `false`.                                              |
| `timeoutMs`      | Longest one request to SendGrid may take, waits on a rate limit included. Defaults to `30000`.                                 |
| `concurrency`    | Most requests one `SendBatch` keeps in flight. Defaults to `16`.                                                               |
| `baseUrl`        | Replaces the region's host, to go through a proxy or a local stand-in. An `http` or `https` URL without credentials.           |

> **Warning:** If the whitelist leaves no `to` recipient, the module skips the send and returns a successful response without a message ID, even if `cc` or `bcc` recipients remain. Do not treat this response as proof of delivery.

## Quick start

In the module that sends email, add the interface:

```bash
pnpm add @antelopejs/interface-email
```

Call `Send` after AntelopeJS loads the configured SendGrid module:

```typescript
import { Send } from "@antelopejs/interface-email";

const result = await Send({
  to: "user@example.com",
  subject: "Welcome",
  text: "Your account is ready.",
  html: "<p>Your account is ready.</p>",
});
```

`result.success` tells you whether SendGrid accepted the request. An accepted email has the status `queued`, or `scheduled` when its `sendAt` is ahead. Neither confirms delivery.

## How each option reaches SendGrid

| Option                                 | What SendGrid receives                                                                                                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `to`, `cc`, `bcc`                      | One personalization. The `to` recipients see each other. At most 1,000 recipients per email.                                                                                                             |
| `replyTo`                              | `reply_to`, or `reply_to_list` for several addresses.                                                                                                                                                    |
| `messageId`, `inReplyTo`, `references` | The `Message-ID`, `In-Reply-To` and `References` headers.                                                                                                                                                |
| `priority`                             | The `X-Priority` and `Importance` headers, which mail clients read. SendGrid does not deliver faster.                                                                                                    |
| `tags`                                 | `categories`, at most 10 per email.                                                                                                                                                                      |
| `metadata`                             | `custom_args`, returned in webhook events, at most 10,000 bytes. SendGrid does not treat them as personal data, so put none there.                                                                       |
| `tracking.opens`, `tracking.clicks`    | `open_tracking` and `click_tracking`. An option you leave out keeps the account's setting. `disabled` turns both off, and Google Analytics tracking with them.                                           |
| `tracking.trackingDomain`              | Refused. SendGrid sets the domain per account, through link branding.                                                                                                                                    |
| `schedule.sendAt`                      | `send_at`, at most 72 hours ahead. SendGrid sends an email whose time has passed at once.                                                                                                                |
| `schedule.timezone`                    | Nothing. A string `sendAt` must end with `Z` or a UTC offset, so it already names an instant. The module refuses any other string.                                                                       |
| `attachments`                          | Base64 content. SendGrid fetches nothing, so the module reads each `path` and downloads each `url`, within `timeoutMs` and without following a redirect. An attachment it cannot read refuses the email. |
| `cid`, `inline`                        | `content_id` and the `inline` disposition. A `cid` makes an attachment inline unless `inline` is `false`.                                                                                                |
| `providerOptions.sendgridIpPoolName`   | `ip_pool_name`. Any other key that starts with `sendgrid` is refused. Keys of other providers are ignored.                                                                                               |

A refused email returns an error before any request to SendGrid. An email of 30 MB or more, attachments included, is refused the same way. In a batch the limit counts the whole request.

> **Warning:** Attachment paths and URLs are read from your server. Never build one from untrusted input.

## Templates

A hosted template is a SendGrid dynamic template, whose ID starts with `d-`:

```typescript
import { SendTemplate } from "@antelopejs/interface-email";

await SendTemplate({
  to: ["alice@example.com", "bob@example.com"],
  template: { id: "d-0123456789abcdef0123456789abcdef" },
  variables: { week: "March 23-29" },
  recipientVariables: {
    "alice@example.com": { name: "Alice" },
    "bob@example.com": { name: "Bob" },
  },
});
```

- With `recipientVariables`, each `to` recipient gets their own copy, with their variables over the shared `variables`. SendGrid takes an address once per request, so the module refuses `cc` and `bcc` when several copies leave.
- A recipient without an entry gets the shared `variables`. An entry that names no recipient is ignored.
- A subject set in the dynamic template wins over `subject`. To set it from code, put `{{{subject}}}` in the template's subject and pass `subject` in `variables`.
- SendGrid sends the active version of a template. The module refuses `template.version`, and the ID of a legacy template.
- An inline template replaces `{{variable}}` in its content, not in the subject. That is its only syntax: the module ignores `template.engine`. It does not escape HTML, so escape untrusted values first. With `recipientVariables`, the module sends the template once and the values as SendGrid substitutions: at most 550 different placeholders and 100,000 bytes per recipient.

## Batches

`SendBatch` takes any number of emails. Those that differ only by recipients, subject, headers, metadata or schedule share one request, up to SendGrid's limit of 1,000 recipients. **Put the shared body and attachments in `defaults`**: 10,000 copies of one newsletter then take 10 requests. An email with its own body, sender, tags or attachments takes its own request, and the module keeps `concurrency` of them in flight. An option left `undefined` on a message takes its value from `defaults`.

The response holds one result per email, at the index of the email in `messages`:

- Emails of one request share a `messageId`. Use `metadata` to tell them apart in webhook events.
- SendGrid refuses a request whole when one email in it is wrong. The module reads which emails SendGrid named, reports those, and sends the others again. After three refusals of one request, it stops and gives the emails left the code `NOT_SENT`.
- After five requests in a row that fail for another reason than their content, the module stops the batch. A silent API ends it after at most five timeouts, not one per email. The emails left have the code `NOT_SENT`.
- With `continueOnError: false`, emails leave in order, and the module sends nothing after the first failure.

## Errors

| Code                                                                                                                                                                                       | Meaning                                                                                                                                                                                           | `retryable`                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `INVALID_ADDRESS`, `MISSING_SENDER`, `MISSING_RECIPIENT`, `MISSING_SUBJECT`, `TOO_MANY_RECIPIENTS`, `INVALID_SCHEDULE`, `INVALID_TEMPLATE_ID`, `VARIABLES_TOO_LARGE`, `UNSUPPORTED_OPTION` | The module refused the email. `error.field` names the option.                                                                                                                                     | no                              |
| `INVALID_MESSAGE`                                                                                                                                                                          | The subject, a header, the metadata, a recipient or a variable SendGrid substitutes holds half of an emoji, such as one cut by `slice()`. In a body or a tag, SendGrid answers `INVALID_REQUEST`. | no                              |
| `ATTACHMENT_UNREADABLE`                                                                                                                                                                    | A file or URL could not be read.                                                                                                                                                                  | for a URL that may answer later |
| `EMAIL_TOO_LARGE`                                                                                                                                                                          | The email reaches 30 MB.                                                                                                                                                                          | no                              |
| `INVALID_REQUEST`                                                                                                                                                                          | SendGrid refused the email (HTTP 400). `error.field` is SendGrid's path to the problem.                                                                                                           | no                              |
| `UNAUTHORIZED`, `FORBIDDEN`                                                                                                                                                                | The API key is wrong (401), or the sender is not verified or the account is blocked (403).                                                                                                        | no                              |
| `RATE_LIMITED`                                                                                                                                                                             | SendGrid's rate limit does not reset within `timeoutMs`. When it does, the module waits and sends the request again itself.                                                                       | yes                             |
| `UNREACHABLE`                                                                                                                                                                              | No connection to SendGrid, so nothing was sent.                                                                                                                                                   | yes                             |
| `API_ERROR`                                                                                                                                                                                | Any other HTTP error.                                                                                                                                                                             | for a 5xx                       |
| `NOT_SENT`                                                                                                                                                                                 | A batch stopped before this email.                                                                                                                                                                | yes                             |
| `OUTCOME_UNKNOWN`                                                                                                                                                                          | The request left and no answer came back: a timeout, a lost connection, or a gateway error (502, 504).                                                                                            | no                              |

> **Warning:** An email with the code `OUTCOME_UNKNOWN` has the status `unknown`. SendGrid may have accepted it, and it has no idempotency key, so sending it again may deliver it twice. The module never does. Look the email up in SendGrid's Email Activity before you decide.

## Testing

`pnpm test` runs the suites against a local stand-in for SendGrid's API, so it needs no key and sends no email. [`SOURCES.md`](./src/test/stand-in/SOURCES.md) names the documentation behind each behaviour of the stand-in.

**The suite has not run on a real SendGrid account yet.** To run it on one, set these variables, in the environment or in a `.env` file, then run `pnpm test`:

| Variable                    | Value                                                                   |
| --------------------------- | ----------------------------------------------------------------------- |
| `SENDGRID_TEST_API_KEY`     | A key with the Mail Send permission. It switches the suite to SendGrid. |
| `SENDGRID_TEST_SENDER`      | A sender the account has verified. Required with the key.               |
| `SENDGRID_TEST_TEMPLATE_ID` | The ID of a dynamic template of the account.                            |
| `SENDGRID_TEST_REGION`      | `eu` for the key of an EU subuser.                                      |

`src/test/account.test.ts` then runs against SendGrid in sandbox mode: SendGrid validates each request, delivers nothing and uses no credit. The other suites break the API's answers or read what it received, so they run only against the stand-in.

## Documentation

- [Email](https://github.com/AntelopeJS/interface-email/tree/main/docs): the `@antelopejs/interface-email` contract this module implements.
- [Configuration](https://framework.antelopejs.com/docs/concepts/configuration): module sources, `config` blocks and environment overrides.
- [SendGrid Mail Send](https://www.twilio.com/docs/sendgrid/api-reference/mail-send): the API behind the module, its limits and its errors.
- [Benchmark](./src/test/benchmark/README.md): why the module calls the API with `fetch`, and how many requests it keeps in flight.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                       | Supported | Tested with |
| ----------------------------- | --------- | ----------- |
| `@antelopejs/interface-core`  | `~0.5.1`  | `0.5.5`     |
| `@antelopejs/interface-email` | `~0.2.2`  | `0.2.3`     |

<!-- antelopejs-docs-compat:end -->

## Contributing

Use the Node.js version in `.nvmrc` and the pnpm version in the `packageManager` field of `package.json`:

```bash
pnpm install --frozen-lockfile
pnpm prepack
pnpm lint
pnpm format:check
pnpm knip
pnpm typecheck
pnpm test
```

Read the [contribution guidelines](CONTRIBUTING.md) before opening a pull request.

## Part of AntelopeJS

This package belongs to [AntelopeJS](https://github.com/AntelopeJS/antelopejs), the TypeScript framework where modules depend on contracts and the application chooses the provider. The open-source back office [AntelopeJS DMS](https://github.com/AntelopeJS/dms) is built on it.

<!-- antelopejs-framework-modules:start -->

| Area         | Contracts                                                                                                                                                                                                                                                                                                                                                                                                                  | Providers                                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API          | [`interface-api`](https://github.com/AntelopeJS/interface-api) · [`interface-api-util`](https://github.com/AntelopeJS/interface-api-util) · [`interface-data-api`](https://github.com/AntelopeJS/interface-data-api)                                                                                                                                                                                                       | [`api`](https://github.com/AntelopeJS/api)                                                                                                                                                                                                          |
| Auth         | [`interface-auth`](https://github.com/AntelopeJS/interface-auth)                                                                                                                                                                                                                                                                                                                                                           | [`auth-jwt`](https://github.com/AntelopeJS/auth-jwt)                                                                                                                                                                                                |
| Database     | [`interface-database`](https://github.com/AntelopeJS/interface-database) · [`interface-database-decorators`](https://github.com/AntelopeJS/interface-database-decorators) · [`interface-database-catalog`](https://github.com/AntelopeJS/interface-database-catalog) · [`interface-mongodb`](https://github.com/AntelopeJS/interface-mongodb) · [`interface-rethinkdb`](https://github.com/AntelopeJS/interface-rethinkdb) | [`postgres`](https://github.com/AntelopeJS/postgres) · [`mysql`](https://github.com/AntelopeJS/mysql) · [`mongodb`](https://github.com/AntelopeJS/mongodb) · [`rethinkdb`](https://github.com/AntelopeJS/rethinkdb)                                 |
| Redis        | [`interface-redis`](https://github.com/AntelopeJS/interface-redis) · [`interface-redis-scheduler`](https://github.com/AntelopeJS/interface-redis-scheduler)                                                                                                                                                                                                                                                                | [`redis`](https://github.com/AntelopeJS/redis)                                                                                                                                                                                                      |
| Email        | [`interface-email`](https://github.com/AntelopeJS/interface-email)                                                                                                                                                                                                                                                                                                                                                         | [`nodemailer`](https://github.com/AntelopeJS/nodemailer) · [`brevo`](https://github.com/AntelopeJS/brevo)                                                                                                                                           |
| File storage | [`interface-file-storage`](https://github.com/AntelopeJS/interface-file-storage)                                                                                                                                                                                                                                                                                                                                           | [`file-storage-local`](https://github.com/AntelopeJS/file-storage-local) · [`file-storage-s3`](https://github.com/AntelopeJS/file-storage-s3)                                                                                                       |
| Payments     | [`interface-payment`](https://github.com/AntelopeJS/interface-payment) · [`interface-subscriptions`](https://github.com/AntelopeJS/interface-subscriptions) · [`interface-stripe`](https://github.com/AntelopeJS/interface-stripe)                                                                                                                                                                                         | [`stripe`](https://github.com/AntelopeJS/stripe) · [`mollie`](https://github.com/AntelopeJS/mollie) · [`checkout-com`](https://github.com/AntelopeJS/checkout-com) · [`payment-subscriptions`](https://github.com/AntelopeJS/payment-subscriptions) |

<!-- antelopejs-framework-modules:end -->

## License

[Apache-2.0](LICENSE)
