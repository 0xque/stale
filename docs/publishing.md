# Publishing to npm

Use a clean checkout of the reviewed commit with Git, Node.js 22.13 or newer and npm. Confirm that the version in package.json is unused, matches the CLI version and belongs to the intended release. Sign in with an account that can publish under the 0xque scope. Have the required second factor available.

```sh
npm ci --ignore-scripts
npm run lint && npm test && npm pack --dry-run
npm publish
```

Stop before publishing if any check fails or the preview contains anything beyond package.json, README.md, LICENSE and the compiled JavaScript in dist. The public access setting is in package.json. The publish hook rebuilds and reruns the suite. After publication, verify the scoped CLI from a separate directory with `npx @0xque/stale --version`.
