# Benchmark

`pnpm bench` compares ways to call Mail Send against the [stand-in](../stand-in/SOURCES.md), in about seven minutes. Each run starts the stand-in and the client in processes of their own, over TLS. The stand-in answers after 60 ms, which is what `api.sendgrid.com` took to answer a request with an invalid key from a cloud host in Europe, its connection already open. The sides alternate, and a run fails when one email is not accepted and delivered.

These numbers were taken on 2026-12-22 with Node.js 24.24.0 on 4 cores. Each is the median of 5 runs, with the range.

## `fetch` is as fast as the official client

2,000 emails of 4 kB, each with its own body, 16 requests at a time:

| Client                               | Emails per second | Client CPU per email   | Connections |
| ------------------------------------ | ----------------- | ---------------------- | ----------- |
| The module, on `fetch`               | 254 (252 to 256)  | 0.83 ms (0.76 to 1.01) | 31          |
| `@sendgrid/client`, on axios         | 257 (255 to 258)  | 0.80 ms (0.76 to 0.83) | 16          |
| `node:https`, connections reused     | 259 (258 to 260)  | 0.29 ms (0.26 to 0.31) | 16          |
| `node:https`, a connection per email | 242 (235 to 244)  | 1.54 ms (1.51 to 1.88) | 2,000       |

The wait for SendGrid limits all four: 16 requests at a time, 60 ms each, give at most 267 emails per second. So the client decides only the CPU cost.

The module uses `fetch`. It costs what the official client costs and adds no dependency, where the official client brings axios and sets no timeout. `node:https` saves half a millisecond of CPU per email, under 1% of the time an email takes, and would need its own code for timeouts, body handling and connection errors.

**Reused connections save CPU and time.** With `node:https`, an email costs 0.29 ms of CPU on a reused connection and 1.54 ms on a new one. A real network, which this benchmark does not have, adds the time to connect: opening a TLS connection to `api.sendgrid.com` took about 30 ms from the same host, half the time of a request. `fetch` opens up to two connections per request in flight and closes one after 4 idle seconds. Both SendGrid hosts kept an idle connection open for the 50 seconds they were watched, so `fetch` lets go of a connection long before SendGrid does. A request sent on a connection that SendGrid is closing would have an unknown outcome.

## 16 requests at a time

| Concurrency | Emails per second      | Client CPU per email   | Connections |
| ----------- | ---------------------- | ---------------------- | ----------- |
| 1           | 16 (16 to 16)          | 4.06 ms (3.29 to 4.13) | 2           |
| 4           | 63 (62 to 63)          | 1.80 ms (1.78 to 2.20) | 7           |
| 16          | 249 (248 to 250)       | 1.20 ms (1.17 to 1.20) | 31          |
| 64          | 931 (922 to 946)       | 0.71 ms (0.68 to 0.76) | 104         |
| 256         | 1,898 (1,835 to 1,994) | 0.64 ms (0.63 to 0.68) | 492         |

The runs at low concurrency send fewer emails, so the start of the process weighs more in their CPU cost.

Throughput follows concurrency up to 64, then the CPU of the client limits it. The default stays at 16 because each request in flight has a price that throughput does not show. When SendGrid goes silent, the outcome of every email in flight is unknown. Each request also holds its whole body, so emails near the 30 MB limit take about 480 MB at 16 and 1.9 GB at 64. Raise `concurrency` for large batches of small emails with their own bodies. SendGrid takes 10,000 requests per second.

## A shared body matters more than both

5,000 emails, 16 requests at a time:

| Emails                | Requests | Emails per second         | Client CPU per email   |
| --------------------- | -------- | ------------------------- | ---------------------- |
| With one shared body  | 5        | 28,489 (25,773 to 29,280) | 0.03 ms (0.03 to 0.04) |
| With their own bodies | 5,000    | 256 (255 to 257)          | 0.74 ms (0.63 to 0.75) |

SendGrid takes 1,000 personalizations per request, so the module packs emails that share their content.
