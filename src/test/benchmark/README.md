# Benchmark

`pnpm bench` compares ways to call Mail Send against the [stand-in](../stand-in/SOURCES.md), in about seven minutes. Each run starts the stand-in and the client in processes of their own, over TLS. The stand-in answers after 60 ms, which is what `api.sendgrid.com` took to answer a request with an invalid key from a cloud host in Europe, its connection already open. The sides alternate, and a run fails when one email is not accepted and delivered.

These numbers were taken on 2026-12-22 with Node.js 24.24.0 on 4 cores. Each is the median of 5 runs, with the range.

## `fetch` is as fast as the official client

2,000 emails of 4 kB, each with its own body, 16 requests at a time:

| Client                               | Emails per second | Client CPU per email   | Connections |
| ------------------------------------ | ----------------- | ---------------------- | ----------- |
| The module, on `fetch`               | 255 (254 to 255)  | 0.82 ms (0.78 to 0.95) | 32          |
| `@sendgrid/client`, on axios         | 256 (254 to 257)  | 0.83 ms (0.78 to 0.90) | 16          |
| `node:https`, connections reused     | 259 (254 to 259)  | 0.32 ms (0.29 to 0.42) | 16          |
| `node:https`, a connection per email | 242 (237 to 242)  | 1.56 ms (1.48 to 1.61) | 2,000       |

The wait for SendGrid limits all four: 16 requests at a time, 60 ms each, give at most 267 emails per second. So the client decides only the CPU cost.

The module uses `fetch`. It costs what the official client costs and adds no dependency, where the official client brings axios and sets no timeout. `node:https` saves half a millisecond of CPU per email, under 1% of the time an email takes, and would need its own code for timeouts, body handling and connection errors.

**Reused connections halve the CPU cost.** They save more on a real network, which this benchmark does not have: opening a TLS connection to `api.sendgrid.com` took about 30 ms from the same host, half the time of a request. `fetch` opens up to two connections per request in flight and closes one after 4 idle seconds. SendGrid kept an idle connection open for 50 seconds, so it does not close one that a request is about to use, which would leave the outcome of that request unknown.

## 16 requests at a time

| Concurrency | Emails per second      | Client CPU per email   | Connections |
| ----------- | ---------------------- | ---------------------- | ----------- |
| 1           | 16 (15 to 16)          | 3.96 ms (3.42 to 4.89) | 2           |
| 4           | 62 (62 to 63)          | 2.10 ms (1.78 to 2.33) | 7           |
| 16          | 247 (246 to 250)       | 1.29 ms (1.14 to 1.35) | 30          |
| 64          | 929 (902 to 938)       | 0.76 ms (0.73 to 0.87) | 96          |
| 256         | 1,777 (1,654 to 1,858) | 0.71 ms (0.68 to 0.77) | 491         |

The runs at low concurrency send fewer emails, so the start of the process weighs more in their CPU cost.

Throughput follows concurrency up to 64, then the CPU of the client limits it. The default stays at 16 because each request in flight has a price that throughput does not show. When SendGrid goes silent, the outcome of every email in flight is unknown. Each request also holds its whole body, so emails near the 30 MB limit take about 480 MB at 16 and 1.9 GB at 64. Raise `concurrency` for large batches of small emails with their own bodies. SendGrid takes 10,000 requests per second.

## A shared body matters more than both

5,000 emails, 16 requests at a time:

| Emails                | Requests | Emails per second         | Client CPU per email   |
| --------------------- | -------- | ------------------------- | ---------------------- |
| With one shared body  | 5        | 24,859 (21,630 to 27,971) | 0.04 ms (0.03 to 0.05) |
| With their own bodies | 5,000    | 255 (254 to 256)          | 0.82 ms (0.74 to 0.91) |

SendGrid takes 1,000 personalizations per request, so the module packs emails that share their content.
