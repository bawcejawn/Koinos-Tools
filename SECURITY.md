# Security

If you find a security problem, please **do not** open a public issue. Use GitHub's private
reporting instead: on this repo, click the **Security** tab, then **Report a vulnerability**.

Nothing in this repo should ever ask for, store or send a private key or seed phrase. If you see
anything that does, treat it as a security problem and report it.

## How the website is published

The website (every tool page people sign from) is published by `.github/workflows/pages.yml`. Its first job,
`gate`, checks with GitHub that the commit being published is the merge of a pull request into `main`. A commit
pushed straight to `main` is never built or published, not even by the scheduled data refresh (audit AB-046).

The repo owner should also turn on GitHub's own protection (Settings → Rules → Rulesets → New branch ruleset, target
`main`): "Restrict deletions", "Block force pushes" and "Require a pull request before merging", plus Settings →
Environments → `github-pages` → Deployment branches: `main` only. Those settings live on GitHub, not in the repo.
