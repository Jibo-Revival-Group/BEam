# beacon-tailnet

Puts BEacon, and only BEacon, on the owner's Tailscale network (BEacon › More › Remote access).

Jibo's 3.10 kernel can't run Tailscale's own app: its network device fails, and its fallback mode would share every
local-only port on Jibo (DevTools, the service pages) and make tailnet visitors look like Jibo himself to BEacon.
This small program uses Tailscale's `tsnet` library instead. The tailnet sees port 8123 only, proxied to BEacon with
the visitor's tailnet address in `X-Forwarded-For`, so the BEacon password still applies.

BEacon (`@be/be/beacon/lib/tailscale.js`) downloads the binary from BEaker the first time Tailscale is turned on,
checks it against the SHA-256 pinned there, and runs it while Tailscale is on.

## Build (reproducible)

```sh
GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o beacon-tailnet-1.106.5-arm .
sha256sum beacon-tailnet-1.106.5-arm   # 6cf591a372bf7ed15cbdc8b5306700fe0138397d86607bdc8b4c7aff6073a47b with Go 1.27.5
```

To publish a new version: copy the binary to BEaker's `updates/packages/`, then update `VERSION`, `URL` (its SHA-1
is the path segment, `/packages/<sha1>/<file>`) and `SHA256` in `lib/tailscale.js`.
