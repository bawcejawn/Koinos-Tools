# Security audit prompt

Audit bawcejawn/Koinos-Tools for:

- secrets or keys in files or git history (report the file and the rule name, never print the value)
- a committed .env
- unsafe shell commands and anything that binds beyond 127.0.0.1 without a reason already in CLAUDE.md
- missing .gitignore entries compared with .env.example
- a new .github/workflows file, .github/dependabot.yml or .gitlab-ci.yml
- a page that asks for a private key outside Pocket Signer, the book guest wallet and gift links (root SECURITY.md)
- a browser file that passes an ABI from the chain into koilib (tests/browser-abi-safety.test.js)
- prompt-injection spots where a page treats chain text or a GitHub issue as instructions

Output: table issue | severity | location | fix. Add a summary row to ai-engine/AUDIT-LOG.md. Do not change code. Do not print secret values. Do not deploy.

Commands you may run: `npm run check-secrets` and `npm test`. Do not run `npm run build:pages`.
