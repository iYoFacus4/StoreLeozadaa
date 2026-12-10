# Visitor metrics setup

The GitHub Pages site is static, so the counters use a Cloudflare Worker and a Durable Object.

1. In GitHub repository **Settings → Secrets and variables → Actions**, add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The token needs permission to edit Workers scripts and Durable Objects for the selected account.
2. Run **Actions → Deploy visitor metrics → Run workflow**. The deployment log prints the Worker URL ending in `.workers.dev`.
3. Set that URL as the value of `window.leozadaaMetricsEndpoint` in `StoreLeozadaa.Web/wwwroot/metrics-config.js` (without a trailing slash), then publish the site.

The total counts one first visit per IP address, using a salted SHA-256 hash; the original address is not stored. It is an approximation: changing IPs may count the same person again, while people sharing an IP may count once. “Online” counts browser sessions that sent a heartbeat in the last 75 seconds, not verified individual people. Browser sessions are shared across tabs on the same browser.
