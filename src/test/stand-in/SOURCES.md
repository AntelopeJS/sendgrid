# What the stand-in is built from

The stand-in is an HTTP server that answers `POST /v3/mail/send` the way SendGrid's documentation says SendGrid answers. Passing against it shows that the module agrees with this reading of the documentation, and nothing more. Each behaviour is listed with what it rests on, all read on 2026-12-22:

- **spec**: SendGrid's OpenAPI description, `github.com/twilio/sendgrid-oai` `spec/json/tsg_mail_v3.json`;
- **doc**: a page under `https://www.twilio.com/docs/sendgrid/`, named by its path;
- **support**: an article on `support.sendgrid.com`;
- **observed**: an answer of `api.sendgrid.com` and `api.eu.sendgrid.com` to a request with an invalid key;
- **third-party**: an answer of SendGrid quoted elsewhere;
- **assumed**: nothing documents it, and the first run on a real account checks it.

## Transport and errors

| Behaviour                                                                                          | Basis                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| HTTP/1.1 with keep-alive. The hosts do not offer HTTP/2, and kept an idle connection open for 50 s | observed                                                                                               |
| An accepted email answers 202 without a body                                                       | spec                                                                                                   |
| The answer carries `X-Message-Id`, one for the whole request                                       | doc `glossary/x-message-id`; one per request is assumed                                                |
| Errors are `{ "errors": [{ "message", "field", "help" }] }`                                        | spec; observed for 401                                                                                 |
| An invalid key answers 401 `The provided authorization grant is invalid, expired, or revoked`      | observed                                                                                               |
| A sender that is not verified answers 403                                                          | doc `api-reference/how-to-use-the-sendgrid-v3-api/responses`; its wording and `field` are assumed      |
| A request without `Accept` answers 406                                                             | doc `api-reference/how-to-use-the-sendgrid-v3-api/errors`                                              |
| Another path answers 404, another method 405                                                       | spec                                                                                                   |
| An email of 30 MB or more is refused, with 413                                                     | doc `api-reference/mail-send` (Limitations) and spec; the limit in bytes, 30 × 1024 × 1024, is assumed |
| 429 `too many requests`, with `X-RateLimit-Limit`, `-Remaining` and `-Reset` in Unix seconds       | doc `api-reference/how-to-use-the-sendgrid-v3-api/rate-limits`                                         |
| 451 means unavailable because of data residency                                                    | doc `api-reference/how-to-use-the-sendgrid-v3-api/errors`                                              |
| Sandbox mode validates the request, answers 200 and delivers nothing                               | doc `for-developers/sending-email/sandbox-mode`; the missing `X-Message-Id` is assumed                 |

## Validation, answered with 400

Messages come from doc `api-reference/mail-send/errors` unless the row says otherwise. The stand-in shortens some.

| Behaviour                                                                                          | Basis                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| One wrong value refuses the whole request, and nothing is sent                                     | doc `api-reference/mail-send` (Validation: the payload is validated before the email is sent), support 34677918767131                           |
| The answer lists as many problems as SendGrid finds                                                | doc `api-reference/mail-send` (Validation)                                                                                                      |
| `field` names the place, as in `personalizations.0.to.0.email`                                     | support 34677918767131 (`personalizations.0`, `content.0.value`); third-party, `github.com/sendgrid/sendgrid-php/issues/277`                    |
| An address that is not one: `Does not contain a valid address.`                                    | third-party, `github.com/sendgrid/sendgrid-php/issues/277`                                                                                      |
| An unknown field or a wrong type is refused                                                        | spec for the fields and types; the wording `Bad Request` is assumed                                                                             |
| Half of a surrogate pair in any text: `Bad Request`, with a null `field`                           | third-party, `zenn.dev/dev_commune/articles/6afb361db509e7`, which shows it for `content`. The other texts are assumed                          |
| At most 1,000 personalizations, and 1,000 recipients in all of them, `to`, `cc` and `bcc` together | doc `api-reference/mail-send/errors`, `api-reference/mail-send` (Limitations)                                                                   |
| Each address appears once in the whole `personalizations` array                                    | doc `api-reference/mail-send/errors`. The support article and the wording for `cc` speak of one personalization, so SendGrid may be less strict |
| `to` is required in each personalization                                                           | spec                                                                                                                                            |
| `send_at` is an integer, at most 72 hours ahead. A past one sends at once                          | spec, doc `api-reference/mail-send/errors`                                                                                                      |
| Custom arguments hold at most 10,000 bytes                                                         | spec, doc `api-reference/mail-send` (Limitations). The errors page says 50,000                                                                  |
| At most 550 substitutions and 100,000 bytes of them per personalization                            | doc `api-reference/mail-send/errors`                                                                                                            |
| Reserved header names                                                                              | spec, doc `api-reference/mail-send/errors`                                                                                                      |
| A subject is required on the message or on every personalization, unless there is a template       | doc `api-reference/mail-send/errors`                                                                                                            |
| Content is required without a template, has no empty value, and `text/plain` comes first           | doc `api-reference/mail-send/errors`                                                                                                            |
| The template must exist                                                                            | doc `api-reference/mail-send/errors`. Sandbox mode does not check its content                                                                   |
| At most 10 categories, unique, of at most 255 characters                                           | spec, doc `api-reference/mail-send/errors`                                                                                                      |
| Attachments are base64, have a filename, and a type without `;`                                    | doc `api-reference/mail-send/errors`                                                                                                            |
| `reply_to` and `reply_to_list` exclude each other                                                  | doc `api-reference/mail-send` (Multiple Reply-To Emails)                                                                                        |

## Delivery

| Behaviour                                                                      | Basis                                                          |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Each personalization is one email. Its `to` recipients see each other          | doc `for-developers/sending-email/personalizations`            |
| A personalization's subject wins over the message's                            | doc `for-developers/sending-email/personalizations`            |
| Substitutions replace their tags in the subject and the content, as plain text | spec, doc `for-developers/sending-email/substitution-tags`     |
| `dynamic_template_data` belongs to one personalization                         | spec. The stand-in records it and does not render the template |

## Faults a test asks for

A lost connection, a silent server, a 502, a 503, a 504 and a refusal, with any status, that names one problem at a time are not SendGrid behaviours the documentation describes. The tests use them to check what the module does when they happen. A 502 or a 504 is read as RFC 9110 defines them: a gateway answered for a server it lost. A 503 is read the same way: the server did not handle the request. A 500 is documented, on `api-reference/how-to-use-the-sendgrid-v3-api/errors`, as a request the server failed to process, so the module reports it as not sent.
