# Hamster Reader Expo host

Expo SDK 57 dev client that hosts the Web reader in a `react-native-webview`.

From the repository root, install dependencies, build the WebView assets, and
start Metro for an existing dev client:

```bash
yarn install --frozen-lockfile
yarn build:webview
yarn host:start                    # optionally: yarn host:start --port <port>
```

The root lockfile covers both reader and the Expo host. The local entry
`app/index.js` imports Expo Router from the root installation, so the manifest
uses an app-relative bundle URL. Metro also uses the root installation for the
shared reader source. No install in `app/` or manual symlink is needed.

From a fresh clone, run `bash scripts/check-expo-host-start.sh` to install,
build, and check the iOS manifest and its bundle over HTTP. The script uses a
temporary localhost port and stops Metro on exit.

To generate or install a native dev client:

```bash
# from repository root
yarn install --frozen-lockfile
yarn prepare:ios            # pinned native edit-menu fix; rerun after installing dependencies
yarn build:webview          # writes app/assets/webreader.zip
yarn verify:webview
yarn host:prebuild
yarn host:android           # or: yarn host:ios on macOS
```

`app/assets/webreader.zip` is generated (gitignored). The app refuses to start the
reader until the zip exists. See `../docs/expo-host.md` for architecture, security
rules and the verification matrix.

The iOS scripts apply the pinned react-native-webview patch automatically.
After upgrading from SDK 54, regenerate the native project with
`yarn host:prebuild --platform ios --clean` before building on macOS. This runs
the UIScene config plugin; Metro reload cannot update the native lifecycle.
Only use `--clean` when native directories contain no manual changes.
When building an existing Xcode workspace directly, run `yarn prepare:ios` from
the repository root first, then rebuild the native app. Metro reload alone does
not install this fix. The script rejects unsupported or divergent native sources.
See `../docs/ham140-ios-scene.md` for the lifecycle change and pending device checks.

Publication cache records use paths relative to the current Documents directory.
Legacy absolute URIs are resolved by stable file ID in the current container, so
covering an existing installation does not require reimporting its books.

The production entry now renders the EPUB/PDF reader. The former diagnostic entry
is retained as source in `webview/diagnostics.html`, outside the production bundle.
See `../docs/integration-acceptance.md` for current results and unpassed gates.
