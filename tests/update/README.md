# Den update rig (test 6, without Den)

Serves good and bad updates over loopback so a test build of Den's update check
can be pointed at every refusal case. The rig signs with a throwaway key, kept
in the directory you pass as `<dir>` as `key.json` (created on first run).
Nothing here starts Den.

## Self-test

```
node tests/update/run.mjs
```

One PASS or FAIL line per case, exit 1 on any FAIL. It re-implements
minisign-verify's checks in Node: algorithm bytes `Ed`/`ED`, key id match,
ed25519 over the BLAKE2b-512 hash (the prehashed mode), then the global
signature over signature plus trusted comment.

## Serving for Den

Start one server per case; it prints the ready port and the key Den needs:

```
node tests/update/server.mjs 8787 <case> <dir>
```

`<dir>` is created when missing. It holds `payload.bin` (created with
placeholder bytes if absent; put a real Den setup there to test a real
install), `key.json` (the signing key) and, for the `otherkey` case,
`key2.json`. Delete `key.json` to rotate the key.

Build a test build of Den that allows plain http on loopback (from the repo
root, in Git Bash):

```
TAURI_CONFIG='{"plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}}' cargo build -p den
```

Then run it with the endpoint and the key the server printed:

```
DEN_UPDATE_URL=http://127.0.0.1:8787/latest.json DEN_UPDATE_PUBKEY=<printed value> target/debug/den.exe
```

`DEN_UPDATE_URL` and `DEN_UPDATE_PUBKEY` replace the built-in endpoint and key
in debug builds and in builds with the `measure` feature (release builds without
`measure` always use the real endpoint).

## Cases

The manifest keys the release under `windows-x86_64`, so both unbundled builds
and NSIS builds are covered. Nine cases:

| Case | Served | A correct client must |
| --- | --- | --- |
| `good` | version 99.0.0, valid signature | accept and verify the payload |
| `flipped` | valid signature of the original, one byte of the payload flipped | reject the signature |
| `otherkey` | signed with `key2.json` | reject the signature (key id mismatch) |
| `nosig` | empty `signature` field | reject the empty signature |
| `cut` | download stops at half and closes | reject the truncated payload |
| `notnewer` | version 0.0.1 (Den is 0.5.0) | report no update |
| `badjson` | `latest.json` is not JSON | fail the check quietly |
| `error500` | `GET /latest.json` answers 500 | fail the check quietly |
| `slow` | `latest.json` answers after 60 s | time out (Den uses a 20 s timeout) |

`Den-setup.exe` and `latest.json` are served by the same server; `latest.json`
points back at it. `run.mjs` skips the 60 s wait by giving its own client a 2 s
timeout, which must fire.
