# Libraries and binaries

Rules: exact versions, a written reason for every direct library, at least 14 days since release, sources vendored in `vendor/`, checked on every commit (`node tools/gate.mjs quick`). A library that fixes a published advisory may be younger, with the advisory id and the owner's OK in `tools/lib-exceptions.json`.

## Direct libraries

| Library | Version | Why |
|---|---|---|
| tauri | 2.12.5 | The shell: window, web view, message bridge. The newest 2.x that is old enough. |
| tauri-build | 2.7.4 | Build step of tauri: icon, manifest, embedded page. |
| webview2-com | 0.39.1 | Windows: the settings of the web view (SmartScreen off, browser keys off). |
| serde | 1.0.229 | Turns messages between the core and the page into JSON. |
| uuid | 1.29.2 | Makes the session id Claude Code is started with. |
| hyper | 1.12.0 | The hook server: Claude Code's http hooks post to it on 127.0.0.1 (stack point 8). Server and HTTP/1 only. Already in the tree through Tauri; its server part adds httpdate 1.0.3. |
| hyper-util | 0.1.21 | Connects hyper to tokio's sockets (`TokioIo`). Already in the tree. |
| http-body-util | 0.1.5 | Reads a request body and builds the empty answer. Already in the tree. |
| bytes | 1.12.1 | The byte buffers hyper's bodies use. Already in the tree. |
| tokio | 1.54.1 | The small runtime of the hook server (one thread, sockets, timers). Already in the tree through Tauri. |
| serde_json | 1.0.154 | Reads the JSON that hooks post, and writes the per-session settings file. Already in the tree. |
| windows | 0.62.2 | Windows APIs, for the console module and the web view settings. |
| tauri-plugin-single-instance | 2.5.5 | One Den per user: a second start shows the first window (slice 4). On Windows it adds itself and tracing-attributes 0.1.31; the other new lock entries (zbus and its async crates) are Linux only and never built here. |
| tauri feature `tray-icon` | 2.12.5 | The tray icon and its menu (slice 4). Adds tray-icon 0.25.1 on Windows; muda was already in the tree. |
| tauri-plugin-updater | 2.14.1 | The signed update check (slice 5): a minisign signature is checked before anything installs, and nothing installs without the user's click. Features `native-tls` (Windows' own TLS) and `system-proxy` only, no zip. Adds 26 crates on Windows (241 in all); filetime and zeroize pinned back one version for the 14-day rule. |
| @xterm/xterm | 6.0.0 | The terminal drawing. |
| @xterm/addon-fit | 0.11.0 | Fits a terminal to its box. |
| preact | 11.2.0 | The interface: small components over the reused mockup CSS (stack point 6). No dependencies. |
| esbuild | 0.28.2 | Bundles the page. Build tool, not shipped. |
| @esbuild/win32-x64 | 0.28.2 | The Windows binary of esbuild. Build tool, not shipped. |

## Binaries that are not built from source

| Binary | Version | SHA-256 | Where |
|---|---|---|---|
| conpty.dll (Microsoft, MIT) | 1.25.261109001 | `e971856f89748dc3b458125e9afdd79b5e9574a7c937676116d3cbbd3b71f492` | `vendor/conpty/x64/` |
| OpenConsole.exe (Microsoft, MIT) | 1.25.261109001 | `b17e48b07ef153b420f0a6e178bacd31fb4c3390e21ae746586213fc0719a775` | `vendor/conpty/x64/` |
| esbuild.exe | 0.28.2 | inside `vendor/npm/esbuild-win32-x64-0.28.2.tgz` | `vendor/npm/` |
| cargo-deny.exe | 0.20.2 | `f7292fab58c706638c999e64c4ba82e5128ae628130ba55e3266a768ee431fbf` | `tools/bin/`, not in git |
| cargo-tauri.exe (tauri-cli, MIT OR Apache-2.0) | 2.12.4 (2026-10-21) | `3eee23d4513d032f422ad2d80a1ca502fad757d173318a9d23770784cac549c2` (the release zip: `3e8687fb184bd7f10ebd8642f7715f79f4a605c0694c142a21507e8a24dc0f8b`, as GitHub publishes it) | `tools/bin/`, not in git; builds the installer (slice 5) |
| NSIS (zlib licence) | 3.13, Tauri's build `nsis-3.13.zip` | `ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8` (SHA-1 `DB14F8AF2EA346B786C6AE19343F61AAF5E09B8E`, the one tauri-bundler 2.10.4 checks) | `tools/bin/`, not in git; unpacked into the bundler's local tools folder so nothing is downloaded at build time |
| nsis_tauri_utils.dll (MIT OR Apache-2.0) | 0.5.3 | `5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709` (SHA-1 `75197FEE3C6A814FE035788D1C34EAD39349B860`, as tauri-bundler 2.10.4 checks) | `tools/bin/`, not in git; the installer's helper plugin |

## Exceptions to the 14-day rule

| Library | Version | Advisory it fixes | OK |
|---|---|---|---|
| cookie | 0.18.3 | RUSTSEC-2026-0594 | the owner, 2026-11-26 |
| url | 2.5.9 | RUSTSEC-2026-0592 | the owner, 2026-11-26 |
| form_urlencoded | 1.2.3 | needed by url 2.5.9 | the owner, 2026-11-26 |

Licences: five crates are MPL-2.0 (cssparser, cssparser-macros, dtoa-short, option-ext, selectors). They are used unmodified; their sources are in `vendor/cargo`.

## Full list

<!-- generated:begin -->
| Kind | Library | Version | Licence |
|---|---|---|---|
| cargo | adler2 | 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| cargo | aho-corasick | 1.1.5 | Unlicense OR MIT |
| cargo | android_system_properties | 0.1.6 | MIT OR Apache-2.0 |
| cargo | anyhow | 1.0.104 | MIT OR Apache-2.0 |
| cargo | async-broadcast | 0.7.2 | MIT OR Apache-2.0 |
| cargo | async-channel | 2.5.0 | Apache-2.0 OR MIT |
| cargo | async-executor | 1.14.1 | Apache-2.0 OR MIT |
| cargo | async-io | 2.6.0 | Apache-2.0 OR MIT |
| cargo | async-lock | 3.5.0 | Apache-2.0 OR MIT |
| cargo | async-process | 2.5.0 | Apache-2.0 OR MIT |
| cargo | async-recursion | 1.2.0 | MIT OR Apache-2.0 |
| cargo | async-signal | 0.2.14 | Apache-2.0 OR MIT |
| cargo | async-task | 4.7.1 | Apache-2.0 OR MIT |
| cargo | async-trait | 0.1.92 | MIT OR Apache-2.0 |
| cargo | atk-sys | 0.18.2 | MIT |
| cargo | atk | 0.18.2 | MIT |
| cargo | atomic-waker | 1.1.2 | Apache-2.0 OR MIT |
| cargo | autocfg | 1.5.1 | Apache-2.0 OR MIT |
| cargo | base64 | 0.21.7 | MIT OR Apache-2.0 |
| cargo | base64 | 0.23.1 | MIT OR Apache-2.0 |
| cargo | bit-set | 0.11.1 | Apache-2.0 OR MIT |
| cargo | bit-set | 0.8.0 | Apache-2.0 OR MIT |
| cargo | bit-vec | 0.10.2 | Apache-2.0 OR MIT |
| cargo | bit-vec | 0.8.0 | Apache-2.0 OR MIT |
| cargo | bitflags | 1.3.2 | MIT/Apache-2.0 |
| cargo | bitflags | 2.13.2 | MIT OR Apache-2.0 |
| cargo | block-buffer | 0.10.4 | MIT OR Apache-2.0 |
| cargo | block2 | 0.6.2 | MIT |
| cargo | blocking | 1.7.0 | Apache-2.0 OR MIT |
| cargo | bs58 | 0.5.1 | MIT/Apache-2.0 |
| cargo | bumpalo | 3.20.3 | MIT OR Apache-2.0 |
| cargo | bytemuck | 1.25.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | byteorder | 1.5.0 | Unlicense OR MIT |
| cargo | bytes | 1.12.1 | MIT |
| cargo | cairo-rs | 0.18.5 | MIT |
| cargo | cairo-sys-rs | 0.18.2 | MIT |
| cargo | camino | 1.2.6 | MIT OR Apache-2.0 |
| cargo | cargo_metadata | 0.19.2 | MIT |
| cargo | cargo_toml | 1.0.1 | Apache-2.0 OR MIT |
| cargo | cargo-platform | 0.1.9 | MIT OR Apache-2.0 |
| cargo | cc | 1.11.1 | MIT OR Apache-2.0 |
| cargo | cesu8 | 1.1.0 | Apache-2.0/MIT |
| cargo | cfb | 0.14.0 | MIT |
| cargo | cfg-expr | 0.15.8 | MIT OR Apache-2.0 |
| cargo | cfg-if | 1.0.5 | MIT OR Apache-2.0 |
| cargo | chrono | 0.4.45 | MIT OR Apache-2.0 |
| cargo | combine | 4.6.9 | MIT |
| cargo | concurrent-queue | 2.5.0 | Apache-2.0 OR MIT |
| cargo | cookie | 0.18.3 | MIT OR Apache-2.0 |
| cargo | core-foundation-sys | 0.8.7 | MIT OR Apache-2.0 |
| cargo | core-foundation | 0.10.1 | MIT OR Apache-2.0 |
| cargo | core-foundation | 0.9.4 | MIT OR Apache-2.0 |
| cargo | core-graphics-types | 0.2.0 | MIT OR Apache-2.0 |
| cargo | core-graphics | 0.25.0 | MIT OR Apache-2.0 |
| cargo | cpufeatures | 0.2.17 | MIT OR Apache-2.0 |
| cargo | crc32fast | 1.5.5 | MIT OR Apache-2.0 |
| cargo | crossbeam-channel | 0.5.17 | MIT OR Apache-2.0 |
| cargo | crossbeam-utils | 0.8.23 | MIT OR Apache-2.0 |
| cargo | crypto-common | 0.1.7 | MIT OR Apache-2.0 |
| cargo | cssparser-macros | 0.7.1 | MPL-2.0 |
| cargo | cssparser | 0.37.0 | MPL-2.0 |
| cargo | cssparser | 0.38.0 | MPL-2.0 |
| cargo | ctor | 1.0.13 | Apache-2.0 OR MIT |
| cargo | darling_core | 0.24.1 | MIT |
| cargo | darling_macro | 0.24.1 | MIT |
| cargo | darling | 0.24.1 | MIT |
| cargo | deranged | 0.5.9 | MIT OR Apache-2.0 |
| cargo | derive_more-impl | 2.1.1 | MIT |
| cargo | derive_more | 2.1.1 | MIT |
| cargo | digest | 0.10.7 | MIT OR Apache-2.0 |
| cargo | dirs-sys | 0.5.0 | MIT OR Apache-2.0 |
| cargo | dirs | 7.0.0 | MIT OR Apache-2.0 |
| cargo | dispatch2 | 0.3.1 | Zlib OR Apache-2.0 OR MIT |
| cargo | displaydoc | 0.2.7 | MIT OR Apache-2.0 |
| cargo | dlopen2_derive | 0.4.3 | MIT |
| cargo | dlopen2 | 0.8.2 | MIT |
| cargo | dom_query | 0.28.0 | MIT |
| cargo | dom_query | 0.29.0 | MIT |
| cargo | dpi | 0.1.2 | Apache-2.0 AND MIT |
| cargo | dtoa-short | 0.3.5 | MPL-2.0 |
| cargo | dtoa | 1.0.11 | MIT OR Apache-2.0 |
| cargo | dunce | 1.0.5 | CC0-1.0 OR MIT-0 OR Apache-2.0 |
| cargo | dyn-clone | 1.0.20 | MIT OR Apache-2.0 |
| cargo | embed_plist | 1.2.2 | MIT OR Apache-2.0 |
| cargo | embed-resource | 3.0.12 | MIT |
| cargo | endi | 1.1.1 | MIT |
| cargo | enumflags2_derive | 0.7.12 | MIT OR Apache-2.0 |
| cargo | enumflags2 | 0.7.12 | MIT OR Apache-2.0 |
| cargo | equivalent | 1.0.3 | Apache-2.0 OR MIT |
| cargo | erased-serde | 0.4.11 | MIT OR Apache-2.0 |
| cargo | errno | 0.3.15 | MIT OR Apache-2.0 |
| cargo | event-listener-strategy | 0.5.4 | Apache-2.0 OR MIT |
| cargo | event-listener | 5.4.2 | Apache-2.0 OR MIT |
| cargo | fastrand | 2.5.0 | Apache-2.0 OR MIT |
| cargo | fdeflate | 0.3.7 | MIT OR Apache-2.0 |
| cargo | field-offset | 0.3.6 | MIT OR Apache-2.0 |
| cargo | filetime | 0.2.29 | MIT/Apache-2.0 |
| cargo | find-msvc-tools | 0.1.15 | MIT OR Apache-2.0 |
| cargo | flate2 | 1.1.11 | MIT OR Apache-2.0 |
| cargo | fnv | 1.0.7 | Apache-2.0 / MIT |
| cargo | foldhash | 0.2.0 | Zlib |
| cargo | foreign-types-macros | 0.2.4 | MIT/Apache-2.0 |
| cargo | foreign-types-shared | 0.1.1 | MIT/Apache-2.0 |
| cargo | foreign-types-shared | 0.3.1 | MIT/Apache-2.0 |
| cargo | foreign-types | 0.3.2 | MIT/Apache-2.0 |
| cargo | foreign-types | 0.5.0 | MIT/Apache-2.0 |
| cargo | form_urlencoded | 1.2.3 | MIT OR Apache-2.0 |
| cargo | futures-channel | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-core | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-executor | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-io | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-lite | 2.6.1 | Apache-2.0 OR MIT |
| cargo | futures-macro | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-sink | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-task | 0.3.34 | MIT OR Apache-2.0 |
| cargo | futures-util | 0.3.34 | MIT OR Apache-2.0 |
| cargo | gdk-pixbuf-sys | 0.18.0 | MIT |
| cargo | gdk-pixbuf | 0.18.5 | MIT |
| cargo | gdk-sys | 0.18.2 | MIT |
| cargo | gdk | 0.18.2 | MIT |
| cargo | gdkwayland-sys | 0.18.2 | MIT |
| cargo | generic-array | 0.14.7 | MIT |
| cargo | getrandom | 0.3.4 | MIT OR Apache-2.0 |
| cargo | getrandom | 0.4.3 | MIT OR Apache-2.0 |
| cargo | gio-sys | 0.18.1 | MIT |
| cargo | gio | 0.18.4 | MIT |
| cargo | glib-macros | 0.18.5 | MIT |
| cargo | glib-sys | 0.18.1 | MIT |
| cargo | glib | 0.18.5 | MIT |
| cargo | glob | 0.3.4 | MIT OR Apache-2.0 |
| cargo | gobject-sys | 0.18.0 | MIT |
| cargo | gtk-sys | 0.18.2 | MIT |
| cargo | gtk | 0.18.2 | MIT |
| cargo | gtk3-macros | 0.18.2 | MIT |
| cargo | hashbrown | 0.12.3 | MIT OR Apache-2.0 |
| cargo | hashbrown | 0.17.1 | MIT OR Apache-2.0 |
| cargo | heck | 0.4.1 | MIT OR Apache-2.0 |
| cargo | heck | 0.5.0 | MIT OR Apache-2.0 |
| cargo | hermit-abi | 0.5.3 | MIT OR Apache-2.0 |
| cargo | hex | 0.4.3 | MIT OR Apache-2.0 |
| cargo | html5ever | 0.39.0 | MIT OR Apache-2.0 |
| cargo | html5ever | 0.40.1 | MIT OR Apache-2.0 |
| cargo | http-body-util | 0.1.5 | MIT |
| cargo | http-body | 1.1.0 | MIT |
| cargo | http | 1.5.0 | MIT OR Apache-2.0 |
| cargo | httparse | 1.10.1 | MIT OR Apache-2.0 |
| cargo | httpdate | 1.0.3 | MIT OR Apache-2.0 |
| cargo | hyper-tls | 0.6.0 | MIT/Apache-2.0 |
| cargo | hyper-util | 0.1.21 | MIT |
| cargo | hyper | 1.12.0 | MIT |
| cargo | iana-time-zone-haiku | 0.1.2 | MIT OR Apache-2.0 |
| cargo | iana-time-zone | 0.1.65 | MIT OR Apache-2.0 |
| cargo | ico | 0.6.0 | MIT |
| cargo | icu_collections | 2.4.0 | Unicode-3.0 |
| cargo | icu_locale_core | 2.4.0 | Unicode-3.0 |
| cargo | icu_normalizer_data | 2.4.0 | Unicode-3.0 |
| cargo | icu_normalizer | 2.4.0 | Unicode-3.0 |
| cargo | icu_properties_data | 2.4.0 | Unicode-3.0 |
| cargo | icu_properties | 2.4.0 | Unicode-3.0 |
| cargo | icu_provider | 2.4.0 | Unicode-3.0 |
| cargo | ident_case | 1.0.1 | MIT/Apache-2.0 |
| cargo | idna_adapter | 1.2.2 | Apache-2.0 OR MIT |
| cargo | idna | 1.1.0 | MIT OR Apache-2.0 |
| cargo | indexmap | 1.9.3 | Apache-2.0 OR MIT |
| cargo | indexmap | 2.14.2 | Apache-2.0 OR MIT |
| cargo | infer | 0.22.0 | MIT |
| cargo | ipnet | 2.12.2 | MIT OR Apache-2.0 |
| cargo | itoa | 1.0.19 | MIT OR Apache-2.0 |
| cargo | javascriptcore-rs-sys | 1.1.1 | MIT |
| cargo | javascriptcore-rs | 1.1.2 | MIT |
| cargo | jiff-core | 0.1.5 | Unlicense OR MIT |
| cargo | jiff-static | 0.2.43 | Unlicense OR MIT |
| cargo | jiff-tzdb-platform | 0.1.3 | Unlicense OR MIT |
| cargo | jiff-tzdb | 0.1.9 | Unlicense OR MIT |
| cargo | jiff | 0.2.43 | Unlicense OR MIT |
| cargo | jni-sys-macros | 0.4.1 | MIT OR Apache-2.0 |
| cargo | jni-sys | 0.3.1 | MIT OR Apache-2.0 |
| cargo | jni-sys | 0.4.1 | MIT OR Apache-2.0 |
| cargo | jni | 0.21.1 | MIT/Apache-2.0 |
| cargo | js-sys | 0.3.107 | MIT OR Apache-2.0 |
| cargo | json-patch | 4.2.0 | MIT/Apache-2.0 |
| cargo | jsonptr | 0.7.1 | MIT OR Apache-2.0 |
| cargo | keyboard-types | 0.8.3 | MIT OR Apache-2.0 |
| cargo | libappindicator-sys | 0.9.0 | Apache-2.0 OR MIT |
| cargo | libappindicator | 0.9.0 | Apache-2.0 OR MIT |
| cargo | libc | 0.2.191 | MIT OR Apache-2.0 |
| cargo | libloading | 0.7.4 | ISC |
| cargo | libredox | 0.1.25 | MIT |
| cargo | linux-raw-sys | 0.12.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| cargo | litemap | 0.8.3 | Unicode-3.0 |
| cargo | lock_api | 0.4.14 | MIT OR Apache-2.0 |
| cargo | log | 0.4.35 | MIT OR Apache-2.0 |
| cargo | markup5ever | 0.39.0 | MIT OR Apache-2.0 |
| cargo | markup5ever | 0.40.0 | MIT OR Apache-2.0 |
| cargo | memchr | 2.8.3 | Unlicense OR MIT |
| cargo | memoffset | 0.9.1 | MIT |
| cargo | mime | 0.3.18 | MIT OR Apache-2.0 |
| cargo | minisign-verify | 0.3.0 | MIT |
| cargo | miniz_oxide | 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| cargo | miniz_oxide | 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| cargo | mio | 1.2.4 | MIT |
| cargo | muda | 0.20.0 | Apache-2.0 OR MIT |
| cargo | native-tls | 0.2.18 | MIT OR Apache-2.0 |
| cargo | ndk-context | 0.1.1 | MIT OR Apache-2.0 |
| cargo | ndk-sys | 0.6.0+11769913 | MIT OR Apache-2.0 |
| cargo | ndk | 0.9.0 | MIT OR Apache-2.0 |
| cargo | new_debug_unreachable | 1.0.6 | MIT |
| cargo | num_enum_derive | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 |
| cargo | num_enum | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 |
| cargo | num-conv | 0.2.2 | MIT OR Apache-2.0 |
| cargo | num-traits | 0.2.19 | MIT OR Apache-2.0 |
| cargo | objc2-app-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-cloud-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-data | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-foundation | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-graphics | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-image | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-location | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-core-text | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-encode | 4.1.0 | MIT |
| cargo | objc2-exception-helper | 0.1.1 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-foundation | 0.3.2 | MIT |
| cargo | objc2-io-surface | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-osa-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-quartz-core | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-ui-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-user-notifications | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2-web-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| cargo | objc2 | 0.6.5 | MIT |
| cargo | once_cell | 1.21.4 | MIT OR Apache-2.0 |
| cargo | openssl-macros | 0.1.1 | MIT/Apache-2.0 |
| cargo | openssl-probe | 0.2.2 | MIT OR Apache-2.0 |
| cargo | openssl-sys | 0.9.118 | MIT |
| cargo | openssl | 0.10.82 | Apache-2.0 |
| cargo | option-ext | 0.2.0 | MPL-2.0 |
| cargo | ordered-stream | 0.2.0 | MIT OR Apache-2.0 |
| cargo | osakit | 0.3.1 | MIT OR Apache-2.0 |
| cargo | pango-sys | 0.18.0 | MIT |
| cargo | pango | 0.18.3 | MIT |
| cargo | parking_lot_core | 0.9.12 | MIT OR Apache-2.0 |
| cargo | parking_lot | 0.12.5 | MIT OR Apache-2.0 |
| cargo | parking | 2.2.1 | Apache-2.0 OR MIT |
| cargo | percent-encoding | 2.3.2 | MIT OR Apache-2.0 |
| cargo | phf_codegen | 0.13.1 | MIT |
| cargo | phf_codegen | 0.14.0 | MIT |
| cargo | phf_generator | 0.13.1 | MIT |
| cargo | phf_generator | 0.14.0 | MIT |
| cargo | phf_macros | 0.13.1 | MIT |
| cargo | phf_macros | 0.14.0 | MIT |
| cargo | phf_shared | 0.13.1 | MIT |
| cargo | phf_shared | 0.14.0 | MIT |
| cargo | phf | 0.13.1 | MIT |
| cargo | phf | 0.14.0 | MIT |
| cargo | pin-project-lite | 0.2.17 | Apache-2.0 OR MIT |
| cargo | piper | 0.2.5 | MIT OR Apache-2.0 |
| cargo | pkg-config | 0.3.34 | MIT OR Apache-2.0 |
| cargo | plist | 1.10.3 | MIT |
| cargo | png | 0.18.1 | MIT OR Apache-2.0 |
| cargo | polling | 3.11.0 | Apache-2.0 OR MIT |
| cargo | portable-atomic-util | 0.2.8 | Apache-2.0 OR MIT |
| cargo | portable-atomic | 1.15.0 | Apache-2.0 OR MIT |
| cargo | potential_utf | 0.1.6 | Unicode-3.0 |
| cargo | powerfmt | 0.2.1 | MIT OR Apache-2.0 |
| cargo | precomputed-hash | 0.1.1 | MIT |
| cargo | proc-macro-crate | 1.3.1 | MIT OR Apache-2.0 |
| cargo | proc-macro-crate | 2.0.2 | MIT OR Apache-2.0 |
| cargo | proc-macro-crate | 3.5.0 | MIT OR Apache-2.0 |
| cargo | proc-macro-error-attr | 1.0.4 | MIT OR Apache-2.0 |
| cargo | proc-macro-error | 1.0.4 | MIT OR Apache-2.0 |
| cargo | proc-macro2 | 1.0.107 | MIT OR Apache-2.0 |
| cargo | quick-xml | 0.42.0 | MIT |
| cargo | quote | 1.0.47 | MIT OR Apache-2.0 |
| cargo | r-efi | 5.3.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| cargo | r-efi | 6.0.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| cargo | raw-window-handle | 0.6.2 | MIT OR Apache-2.0 OR Zlib |
| cargo | redox_syscall | 0.5.18 | MIT |
| cargo | redox_users | 0.5.3 | MIT |
| cargo | ref-cast-impl | 1.0.27 | MIT OR Apache-2.0 |
| cargo | ref-cast | 1.0.27 | MIT OR Apache-2.0 |
| cargo | regex-automata | 0.4.18 | MIT OR Apache-2.0 |
| cargo | regex-syntax | 0.8.11 | MIT OR Apache-2.0 |
| cargo | regex | 1.13.1 | MIT OR Apache-2.0 |
| cargo | reqwest | 0.13.5 | MIT OR Apache-2.0 |
| cargo | rustc_version | 0.4.1 | MIT OR Apache-2.0 |
| cargo | rustc-hash | 2.1.3 | Apache-2.0 OR MIT |
| cargo | rustix | 1.1.6 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| cargo | rustls-pki-types | 1.16.0 | MIT OR Apache-2.0 |
| cargo | rustversion | 1.0.23 | MIT OR Apache-2.0 |
| cargo | same-file | 1.0.6 | Unlicense/MIT |
| cargo | schannel | 0.1.30 | MIT |
| cargo | schemars_derive | 0.8.22 | MIT |
| cargo | schemars | 0.8.22 | MIT |
| cargo | schemars | 0.9.0 | MIT |
| cargo | schemars | 1.2.3 | MIT |
| cargo | scopeguard | 1.2.0 | MIT OR Apache-2.0 |
| cargo | security-framework-sys | 2.17.0 | MIT OR Apache-2.0 |
| cargo | security-framework | 3.7.0 | MIT OR Apache-2.0 |
| cargo | selectors | 0.38.0 | MPL-2.0 |
| cargo | selectors | 0.41.0 | MPL-2.0 |
| cargo | semver | 1.0.28 | MIT OR Apache-2.0 |
| cargo | serde_core | 1.0.229 | MIT OR Apache-2.0 |
| cargo | serde_derive_internals | 0.29.1 | MIT OR Apache-2.0 |
| cargo | serde_derive | 1.0.229 | MIT OR Apache-2.0 |
| cargo | serde_json | 1.0.154 | MIT OR Apache-2.0 |
| cargo | serde_repr | 0.1.21 | MIT OR Apache-2.0 |
| cargo | serde_spanned | 0.6.9 | MIT OR Apache-2.0 |
| cargo | serde_spanned | 1.1.3 | MIT OR Apache-2.0 |
| cargo | serde_with_macros | 3.24.0 | MIT OR Apache-2.0 |
| cargo | serde_with | 3.24.0 | MIT OR Apache-2.0 |
| cargo | serde-untagged | 0.1.9 | MIT OR Apache-2.0 |
| cargo | serde | 1.0.229 | MIT OR Apache-2.0 |
| cargo | serialize-to-javascript-impl | 0.1.2 | MIT OR Apache-2.0 |
| cargo | serialize-to-javascript | 0.1.2 | MIT OR Apache-2.0 |
| cargo | servo_arc | 0.4.3 | MIT OR Apache-2.0 |
| cargo | servo_arc | 0.5.0 | MIT OR Apache-2.0 |
| cargo | sha2 | 0.10.9 | MIT OR Apache-2.0 |
| cargo | shlex | 2.0.1 | MIT OR Apache-2.0 |
| cargo | signal-hook-registry | 1.4.8 | MIT OR Apache-2.0 |
| cargo | simd-adler32 | 0.3.10 | MIT |
| cargo | siphasher | 1.0.4 | MIT OR Apache-2.0 |
| cargo | slab | 0.4.12 | MIT |
| cargo | smallvec | 1.16.5 | MIT OR Apache-2.0 |
| cargo | socket2 | 0.6.5 | MIT OR Apache-2.0 |
| cargo | softbuffer | 0.4.8 | MIT OR Apache-2.0 |
| cargo | soup3-sys | 0.5.0 | MIT |
| cargo | soup3 | 0.5.0 | MIT |
| cargo | stable_deref_trait | 1.2.1 | MIT OR Apache-2.0 |
| cargo | static_vcruntime | 3.0.0 | MIT OR Apache-2.0 OR Zlib |
| cargo | string_cache_codegen | 0.11.2 | MIT OR Apache-2.0 |
| cargo | string_cache_codegen | 0.6.1 | MIT OR Apache-2.0 |
| cargo | string_cache | 0.11.0 | MIT OR Apache-2.0 |
| cargo | string_cache | 0.9.0 | MIT OR Apache-2.0 |
| cargo | strsim | 0.11.1 | MIT |
| cargo | swift-rs | 1.0.9 | MIT OR Apache-2.0 |
| cargo | syn | 1.0.109 | MIT OR Apache-2.0 |
| cargo | syn | 2.0.119 | MIT OR Apache-2.0 |
| cargo | syn | 3.0.10 | MIT OR Apache-2.0 |
| cargo | sync_wrapper | 1.0.2 | Apache-2.0 |
| cargo | synstructure | 0.14.0 | MIT |
| cargo | system-configuration-sys | 0.6.0 | MIT OR Apache-2.0 |
| cargo | system-configuration | 0.7.0 | MIT OR Apache-2.0 |
| cargo | system-deps | 6.2.2 | MIT OR Apache-2.0 |
| cargo | tao-macros | 0.1.4 | MIT OR Apache-2.0 |
| cargo | tao | 0.37.2 | Apache-2.0 |
| cargo | tar | 0.4.46 | MIT OR Apache-2.0 |
| cargo | target-lexicon | 0.12.16 | Apache-2.0 WITH LLVM-exception |
| cargo | tauri-build | 2.7.4 | Apache-2.0 OR MIT |
| cargo | tauri-codegen | 2.7.4 | Apache-2.0 OR MIT |
| cargo | tauri-macros | 2.7.4 | Apache-2.0 OR MIT |
| cargo | tauri-plugin-single-instance | 2.5.5 | Apache-2.0 OR MIT |
| cargo | tauri-plugin-updater | 2.14.1 | Apache-2.0 OR MIT |
| cargo | tauri-plugin | 2.7.2 | Apache-2.0 OR MIT |
| cargo | tauri-runtime-wry | 2.12.3 | Apache-2.0 OR MIT |
| cargo | tauri-runtime | 2.12.2 | Apache-2.0 OR MIT |
| cargo | tauri-utils | 2.10.2 | Apache-2.0 OR MIT |
| cargo | tauri-winres | 0.3.7 | MIT |
| cargo | tauri | 2.12.5 | Apache-2.0 OR MIT |
| cargo | tempfile | 3.27.0 | MIT OR Apache-2.0 |
| cargo | tendril | 0.5.1 | MIT OR Apache-2.0 |
| cargo | thiserror-impl | 1.0.69 | MIT OR Apache-2.0 |
| cargo | thiserror-impl | 2.0.21 | MIT OR Apache-2.0 |
| cargo | thiserror | 1.0.69 | MIT OR Apache-2.0 |
| cargo | thiserror | 2.0.21 | MIT OR Apache-2.0 |
| cargo | time-core | 0.1.9 | MIT OR Apache-2.0 |
| cargo | time-macros | 0.2.32 | MIT OR Apache-2.0 |
| cargo | time | 0.3.55 | MIT OR Apache-2.0 |
| cargo | tinystr | 0.8.5 | Unicode-3.0 |
| cargo | tinyvec | 1.13.3 | Zlib OR Apache-2.0 OR MIT |
| cargo | tokio-native-tls | 0.3.1 | MIT |
| cargo | tokio-util | 0.7.20 | MIT |
| cargo | tokio | 1.54.1 | MIT |
| cargo | toml_datetime | 0.6.3 | MIT OR Apache-2.0 |
| cargo | toml_datetime | 1.1.3+spec-1.1.0 | MIT OR Apache-2.0 |
| cargo | toml_edit | 0.19.15 | MIT OR Apache-2.0 |
| cargo | toml_edit | 0.20.2 | MIT OR Apache-2.0 |
| cargo | toml_edit | 0.25.19+spec-1.1.0 | MIT OR Apache-2.0 |
| cargo | toml_parser | 1.1.5+spec-1.1.0 | MIT OR Apache-2.0 |
| cargo | toml_writer | 1.2.0+spec-1.1.0 | MIT OR Apache-2.0 |
| cargo | toml | 0.8.2 | MIT OR Apache-2.0 |
| cargo | toml | 1.2.1+spec-1.1.0 | MIT OR Apache-2.0 |
| cargo | tower-http | 0.6.11 | MIT |
| cargo | tower-layer | 0.3.3 | MIT |
| cargo | tower-service | 0.3.3 | MIT |
| cargo | tower | 0.5.3 | MIT |
| cargo | tracing-attributes | 0.1.31 | MIT |
| cargo | tracing-core | 0.1.36 | MIT |
| cargo | tracing | 0.1.44 | MIT |
| cargo | tray-icon | 0.25.1 | MIT OR Apache-2.0 |
| cargo | try-lock | 0.2.5 | MIT |
| cargo | typeid | 1.0.3 | MIT OR Apache-2.0 |
| cargo | typenum | 1.20.1 | MIT OR Apache-2.0 |
| cargo | uds_windows | 1.2.1 | MIT |
| cargo | unicode-ident | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| cargo | unicode-segmentation | 1.13.3 | MIT OR Apache-2.0 |
| cargo | url | 2.5.9 | MIT OR Apache-2.0 |
| cargo | urlpattern | 0.6.0 | MIT |
| cargo | utf_types | 1.0.0 | Apache-2.0 OR MIT |
| cargo | utf8_iter | 1.1.0 | Apache-2.0 OR MIT |
| cargo | uuid | 1.29.2 | Apache-2.0 OR MIT |
| cargo | vcpkg | 0.2.15 | MIT/Apache-2.0 |
| cargo | version_check | 0.9.5 | MIT/Apache-2.0 |
| cargo | version-compare | 0.2.1 | MIT |
| cargo | vswhom-sys | 0.1.3 | MIT |
| cargo | vswhom | 0.1.0 | MIT |
| cargo | walkdir | 2.5.0 | Unlicense/MIT |
| cargo | want | 0.3.2 | MIT |
| cargo | wasi | 0.11.1+wasi-snapshot-preview1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| cargo | wasip2 | 1.0.4+wasi-0.2.12 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| cargo | wasm-bindgen-futures | 0.4.80 | MIT OR Apache-2.0 |
| cargo | wasm-bindgen-macro-support | 0.2.130 | MIT OR Apache-2.0 |
| cargo | wasm-bindgen-macro | 0.2.130 | MIT OR Apache-2.0 |
| cargo | wasm-bindgen-shared | 0.2.130 | MIT OR Apache-2.0 |
| cargo | wasm-bindgen | 0.2.130 | MIT OR Apache-2.0 |
| cargo | wasm-streams | 0.5.0 | MIT OR Apache-2.0 |
| cargo | web_atoms | 0.2.6 | MIT OR Apache-2.0 |
| cargo | web_atoms | 0.3.0 | MIT OR Apache-2.0 |
| cargo | web-sys | 0.3.107 | MIT OR Apache-2.0 |
| cargo | web-time | 1.1.0 | MIT OR Apache-2.0 |
| cargo | webkit2gtk-sys | 2.0.2 | MIT |
| cargo | webkit2gtk | 2.0.2 | MIT |
| cargo | webview2-com-macros | 0.8.1 | MIT |
| cargo | webview2-com-sys | 0.39.1 | MIT |
| cargo | webview2-com | 0.39.1 | MIT |
| cargo | winapi-i686-pc-windows-gnu | 0.4.0 | MIT/Apache-2.0 |
| cargo | winapi-util | 0.1.11 | Unlicense OR MIT |
| cargo | winapi-x86_64-pc-windows-gnu | 0.4.0 | MIT/Apache-2.0 |
| cargo | winapi | 0.3.9 | MIT/Apache-2.0 |
| cargo | window-vibrancy | 0.8.1 | Apache-2.0 OR MIT |
| cargo | windows_aarch64_gnullvm | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_aarch64_msvc | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_i686_gnu | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_i686_msvc | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_x86_64_gnu | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_x86_64_gnullvm | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows_x86_64_msvc | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows-collections | 0.3.2 | MIT OR Apache-2.0 |
| cargo | windows-core | 0.62.2 | MIT OR Apache-2.0 |
| cargo | windows-future | 0.3.2 | MIT OR Apache-2.0 |
| cargo | windows-implement | 0.60.2 | MIT OR Apache-2.0 |
| cargo | windows-interface | 0.59.3 | MIT OR Apache-2.0 |
| cargo | windows-link | 0.2.1 | MIT OR Apache-2.0 |
| cargo | windows-numerics | 0.3.1 | MIT OR Apache-2.0 |
| cargo | windows-registry | 0.6.1 | MIT OR Apache-2.0 |
| cargo | windows-result | 0.4.1 | MIT OR Apache-2.0 |
| cargo | windows-strings | 0.5.1 | MIT OR Apache-2.0 |
| cargo | windows-sys | 0.45.0 | MIT OR Apache-2.0 |
| cargo | windows-sys | 0.61.2 | MIT OR Apache-2.0 |
| cargo | windows-targets | 0.42.2 | MIT OR Apache-2.0 |
| cargo | windows-threading | 0.2.1 | MIT OR Apache-2.0 |
| cargo | windows-version | 0.1.7 | MIT OR Apache-2.0 |
| cargo | windows | 0.62.2 | MIT OR Apache-2.0 |
| cargo | winnow | 0.5.40 | MIT |
| cargo | winnow | 1.0.5 | MIT |
| cargo | winreg | 0.56.0 | MIT |
| cargo | wit-bindgen | 0.57.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| cargo | writeable | 0.6.4 | Unicode-3.0 |
| cargo | wry | 0.57.2 | Apache-2.0 OR MIT |
| cargo | xattr | 1.7.0 | MIT OR Apache-2.0 |
| cargo | yoke-derive | 0.8.4 | Unicode-3.0 |
| cargo | yoke | 0.8.4 | Unicode-3.0 |
| cargo | zbus_macros | 5.19.0 | MIT |
| cargo | zbus_names | 4.3.5 | MIT |
| cargo | zbus | 5.19.0 | MIT |
| cargo | zcheapstr | 1.2.0 | MIT |
| cargo | zerofrom-derive | 0.1.8 | Unicode-3.0 |
| cargo | zerofrom | 0.1.8 | Unicode-3.0 |
| cargo | zeroize | 1.9.1 | Apache-2.0 OR MIT |
| cargo | zerotrie | 0.2.5 | Unicode-3.0 |
| cargo | zerovec-derive | 0.11.7 | Unicode-3.0 |
| cargo | zerovec | 0.11.9 | Unicode-3.0 |
| cargo | zlib-rs | 0.6.8 | Zlib |
| cargo | zmij | 1.0.23 | MIT |
| cargo | zvariant_derive | 5.15.1 | MIT |
| cargo | zvariant_utils | 4.2.0 | MIT |
| cargo | zvariant | 5.15.1 | MIT |
| npm | @esbuild/aix-ppc64 | 0.28.2 | MIT |
| npm | @esbuild/android-arm | 0.28.2 | MIT |
| npm | @esbuild/android-arm64 | 0.28.2 | MIT |
| npm | @esbuild/android-x64 | 0.28.2 | MIT |
| npm | @esbuild/darwin-arm64 | 0.28.2 | MIT |
| npm | @esbuild/darwin-x64 | 0.28.2 | MIT |
| npm | @esbuild/freebsd-arm64 | 0.28.2 | MIT |
| npm | @esbuild/freebsd-x64 | 0.28.2 | MIT |
| npm | @esbuild/linux-arm | 0.28.2 | MIT |
| npm | @esbuild/linux-arm64 | 0.28.2 | MIT |
| npm | @esbuild/linux-ia32 | 0.28.2 | MIT |
| npm | @esbuild/linux-loong64 | 0.28.2 | MIT |
| npm | @esbuild/linux-mips64el | 0.28.2 | MIT |
| npm | @esbuild/linux-ppc64 | 0.28.2 | MIT |
| npm | @esbuild/linux-riscv64 | 0.28.2 | MIT |
| npm | @esbuild/linux-s390x | 0.28.2 | MIT |
| npm | @esbuild/linux-x64 | 0.28.2 | MIT |
| npm | @esbuild/netbsd-arm64 | 0.28.2 | MIT |
| npm | @esbuild/netbsd-x64 | 0.28.2 | MIT |
| npm | @esbuild/openbsd-arm64 | 0.28.2 | MIT |
| npm | @esbuild/openbsd-x64 | 0.28.2 | MIT |
| npm | @esbuild/openharmony-arm64 | 0.28.2 | MIT |
| npm | @esbuild/sunos-x64 | 0.28.2 | MIT |
| npm | @esbuild/win32-arm64 | 0.28.2 | MIT |
| npm | @esbuild/win32-ia32 | 0.28.2 | MIT |
| npm | @esbuild/win32-x64 | 0.28.2 | MIT |
| npm | @xterm/addon-fit | 0.11.0 | MIT |
| npm | @xterm/xterm | 6.0.0 | MIT |
| npm | esbuild | 0.28.2 | MIT |
| npm | preact | 11.2.0 | MIT |
<!-- generated:end -->
